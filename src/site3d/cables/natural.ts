/**
 * The cables as they are drawn: held where something holds them, and hanging free in between. The router's plan, its
 * lengths and its lanes are not changed.
 */
import type { SiteLayout } from '../layout/site-layout';
import { CABLE_SPECS } from './cable-kinds';
import { type Grip, hangingFree, type Strand } from './free-parts';
import { chance, Holders, type Strap } from './held';
import { add, along, dist, dot, mul, type P, sub } from './path';
import type { Placement } from './ports';
import type { CablePlan, CableRun, RoutedRun } from './route-cables';
import { lanePoint, RouteGraph, type Way } from './routes';
import type { Body } from './space';
import { finish, type Steps } from './steps';

export interface DrawnPlan extends CablePlan {
  /** Straps around the bundles as they lie now; they take the place of the plain ties */
  readonly straps: readonly Strap[];
}

/** Distance between two points of a cable while its shape is worked out, mm */
const STEP = 12;
/** A cable that can bend so tightly, mm, would turn right at its plug: its next point goes straight out too */
const LIMP = 12;
/** How far a drawn line may be from the curve, mm */
const FINE = 0.5;

/** How many bend radii a cable needs from its plug to where it can be held */
const COMES_ROUND = 3;
/** The same from a hole in the wall, where it still has to come down to what carries it */
const COMES_DOWN = 7;

const mm = (v: readonly [number, number, number]): P => [v[0] * 1000, v[1] * 1000, v[2] * 1000];
const metres = (v: P): [number, number, number] => [v[0] / 1000, v[1] / 1000, v[2] / 1000];

/** Points at even distances along a line */
function evenly(line: readonly P[], step: number): P[] {
  const starts = [0];
  for (let i = 1; i < line.length; i++) {
    starts.push(starts[i - 1] + dist(line[i], line[i - 1]));
  }
  const long = starts[starts.length - 1];
  const parts = Math.max(4, Math.round(long / step));
  const out: P[] = [];
  let i = 0;
  for (let k = 0; k <= parts; k++) {
    const s = (long * k) / parts;
    while (i < line.length - 2 && s > starts[i + 1]) {
      i++;
    }
    out.push(along(line[i], sub(line[i + 1], line[i]), (s - starts[i]) / (starts[i + 1] - starts[i] || 1)));
  }

  return out;
}

/** From 1 at the place to 0 far from it */
function fade(far: number): number {
  const t = Math.max(0, 1 - Math.max(0, far - 45) / ASIDE);

  return t * t * (3 - 2 * t);
}

/** How stiff a cable is and how much too long it was cut, by its kind and its name */
function nature({ id, kind, radiusM }: RoutedRun): { stiff: number; slack: number } {
  const stiff = radiusM > 0.004 ? 0.5 : kind === 'power' || kind === 'data' ? 0.32 : radiusM < 0.002 ? 0.12 : 0.2;

  // Many network cables of one length lie side by side, where equal ones would look like a comb
  const more = kind === 'lan' ? 0.09 : 0.012 + 0.035 * (1 - stiff * 1.6);

  return { stiff, slack: 0.008 + more * chance(id) };
}

/** A smooth line through where the points are, with no more points than its bends need */
function smooth(points: readonly P[]): P[] {
  const last = points.length - 1;
  const p = (i: number): P => points[Math.max(0, Math.min(last, i))];
  const fine: P[] = [points[0]];
  for (let i = 0; i < last; i++) {
    for (const t of [0, 1 / 3, 2 / 3]) {
      if (i + t === 0) {
        continue;
      }
      const [a, b, c, d] = [p(i - 1), p(i), p(i + 1), p(i + 2)];
      const [w0, w1, w2, w3] = [(1 - t) ** 3 / 6, (3 * t ** 3 - 6 * t * t + 4) / 6, (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6, t ** 3 / 6];
      fine.push([0, 1, 2].map((k) => w0 * a[k] + w1 * b[k] + w2 * c[k] + w3 * d[k]) as unknown as P);
    }
  }
  fine.push(points[last]);
  const out: P[] = [fine[0]];
  let from = 0;
  while (from < fine.length - 1) {
    let to = from + 1;
    while (to < fine.length - 1 && to - from < 40 && isStraight(fine, from, to + 1)) {
      to++;
    }
    out.push(fine[to]);
    from = to;
  }

  return out;
}

function isStraight(line: readonly P[], from: number, to: number): boolean {
  const [a, b] = [line[from], line[to]];
  const d = sub(b, a);
  const long2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2 || 1;
  for (let i = from + 1; i < to; i++) {
    const q = sub(line[i], a);
    const t = (q[0] * d[0] + q[1] * d[1] + q[2] * d[2]) / long2;
    if ((q[0] - d[0] * t) ** 2 + (q[1] - d[1] * t) ** 2 + (q[2] - d[2] * t) ** 2 > FINE * FINE) {
      return false;
    }
  }

  return true;
}

/** Bodies as the router checks them: the real shape of a model where it is known */
function solidOf(bodies: readonly Body[]): Body[] {
  const shaped = new Set(bodies.filter((b) => b.isFine).map((b) => b.key));

  return bodies.filter((b) => !b.key.endsWith(' front') && (b.isFine || !shaped.has(b.key)));
}

/** Thickness of the bar under a level lacing route, and its top over the lowest lane, mm */
const BAR = 16;
const OVER_LOW = 6;

/** The lacing bars that a layout names as routes. A cable that only crosses one lies on it. */
function barsOf(ways: readonly Way[]): Body[] {
  return ways.flatMap(({ route, path: [a, b, more] }): Body[] => {
    if (route.type !== 'lacing' || more || Math.abs(b[1] - a[1]) > 1) {
      return [];
    }
    const top = a[1] - route.depth * 500 + OVER_LOW;
    const edge = (k: number, by: -1 | 1): number => (by < 0 ? Math.min(a[k], b[k]) : Math.max(a[k], b[k])) + (by * BAR) / 2;

    return [{ key: `bar ${route.id}`, isFine: true, low: [edge(0, -1), top - BAR, edge(2, -1)], high: [edge(0, 1), top, edge(2, 1)] }];
  });
}

/**
 * Cords that come out of a brush panel and hang down over other units go out where front panels carry no writing: left of
 * the middle, after the name and before the lamps. The router only looks for the shortest way.
 */
const BLANK = { from: -52, apart: 16 };
/** From how far below the brush panel a cord hangs in front of something else, and over what length it moves aside, mm */
const OVER = 88;
const ASIDE = 260;

/** Whether a plug is on the same rack as a brush panel and well below it. Its other end may be at a wall far away. */
const isBelow = (plug: P, panel: P): boolean => panel[1] - plug[1] > OVER && Math.hypot(plug[0] - panel[0], plug[2] - panel[2]) < 500;

/** How far each cord moves sideways in its brush panel, with the place where it goes through */
function blankPlaces(plan: CablePlan, ways: readonly Way[]): Map<string, { at: P; by: P }> {
  const moves = new Map<string, { at: P; by: P }>();
  for (const way of ways) {
    if (!way.route.id.startsWith('brush-panel')) {
      continue;
    }
    plan.cables
      .flatMap((c) => c.lanes.filter((l) => l.route === way.route.id).map((lane) => ({ c, at: lanePoint(way, way.length / 2, lane), w: lane.w })))
      .filter(({ c, at }) => c.runs.some((r) => r.ends.some((e) => dot(e.out, way.across[0]) ** 2 < 0.1 && e.out[2] > 0.5 && isBelow(mm(e.at), at))))
      .toSorted((a, b) => a.w - b.w)
      .forEach(({ c, at, w }, k) => {
        moves.set(c.id, { at, by: mul(way.across[0], BLANK.from + BLANK.apart * k - w) });
      });
  }

  return moves;
}

/** So far from straight a cable already is one step out of its plug, as a part of that step */
const TURNED = 0.3;

interface Piece {
  readonly cable: RoutedRun;
  readonly run: CableRun;
  readonly points: readonly P[];
  readonly grip: readonly Grip[];
}

/** The station around the cables */
export interface Around {
  readonly layout: SiteLayout;
  readonly placement: Placement;
}

/** Lets the cables of a plan hang */
export const naturalPlan = (plan: CablePlan, around: Around): DrawnPlan => finish(hanging(plan, around));

/** The same in small steps */
export function* hanging(plan: CablePlan, { layout, placement }: Around): Steps<DrawnPlan> {
  const { ways } = new RouteGraph(layout.routes, placement);
  const holders = new Holders(ways, plan.cables);
  const moves = blankPlaces(plan, ways);
  const pieces: Piece[] = [];
  const strands: Strand[] = [];
  for (const cable of plan.cables) {
    yield;
    if (cable.kind === 'waveguide') {
      continue;
    }
    const { bend } = CABLE_SPECS[cable.kind];
    const { stiff, slack } = nature(cable);
    for (const run of cable.runs) {
      const line = evenly(run.points.map(mm), STEP);
      const boots = run.ends.map((e) => ({ at: mm(e.at), reach: e.plug.reach + 2 }));
      // A plug needs a bend of its own before a strap or a tray may hold the cable
      const mouths = [line[0], line[line.length - 1]].filter((end) => boots.every((b) => dist(b.at, end) > 1));
      const isNearPlug = line.map((p) => boots.some((b) => dist(b.at, p) < b.reach + bend * COMES_ROUND) || mouths.some((q) => dist(q, p) < bend * COMES_DOWN));
      const held = holders.hold(cable, line, { bend, isNearPlug });
      const grip = line.map((p, i): Grip => {
        if (i < 2 || i > line.length - 3 || boots.some((b) => dist(b.at, p) < b.reach)) {
          return 'fixed';
        }

        // One point alone is a cable passing by, not something that carries it
        return held[i] && (held[i - 1] || held[i + 1]) ? 'lies' : 'free';
      });
      run.ends.forEach((e, k) => {
        // Straight out of its plug, also where the router turned at once
        const isFirst = dist(mm(e.at), line[0]) < dist(mm(e.at), line[line.length - 1]);
        const second = line[isFirst ? 1 : line.length - 2];
        const isAskew = dist(second, along(mm(e.at), e.out, STEP)) > STEP * TURNED;
        for (let i = 0; i < (bend <= LIMP || isAskew ? 2 : 1) && k < 2; i++) {
          const n = isFirst ? i : line.length - 1 - i;
          line[n] = along(mm(e.at), e.out, i * STEP);
          grip[n] = 'fixed';
        }
      });
      const move = moves.get(cable.id);
      const points = line.map((p, i) => {
        const at = held[i] ?? p;

        return move && grip[i] !== 'fixed' ? add(at, mul(move.by, fade(dist(move.at, p)))) : at;
      });
      pieces.push({ cable, run, points, grip });
      strands.push({ points, grip, radius: cable.radiusM * 1000, bend, stiff, slack });
    }
  }
  const hung: P[][] = [];
  for (const line of yield* hangingFree(strands, [...solidOf(placement.bodies), ...barsOf(ways)])) {
    yield;
    hung.push(smooth(line));
  }
  const byCable = new Map<string, CableRun[]>();
  const strapped = new Map<string, P[]>();
  for (const [i, { cable, run, points, grip }] of pieces.entries()) {
    const runs = byCable.get(cable.id) ?? [];
    byCable.set(cable.id, [...runs, { ends: run.ends, points: hung[i].map(metres) }]);
    strapped.set(cable.id, [...(strapped.get(cable.id) ?? []), ...points.filter((_, k) => grip[k] === 'lies')]);
  }
  const cables = plan.cables.map((c): RoutedRun => {
    const runs = byCable.get(c.id);
    if (!runs) {
      return c;
    }
    const points = runs.flatMap((r) => r.points);

    return { ...c, runs, points, flag: c.flag && { ...c.flag, at: metres(nearestOn(points.map(mm), mm(c.flag.at))) } };
  });

  return { ...plan, cables, straps: holders.straps((id, at) => strapped.get(id)?.some((p) => dist(p, at) < STEP) ?? false) };
}

function nearestOn(line: readonly P[], to: P): P {
  let best = line[0];
  for (let i = 1; i < line.length; i++) {
    const d = sub(line[i], line[i - 1]);
    const q = sub(to, line[i - 1]);
    const t = Math.max(0, Math.min(1, (q[0] * d[0] + q[1] * d[1] + q[2] * d[2]) / (d[0] ** 2 + d[1] ** 2 + d[2] ** 2 || 1)));
    const p = along(line[i - 1], d, t);
    if (dist(p, to) < dist(best, to)) {
      best = p;
    }
  }

  return best;
}
