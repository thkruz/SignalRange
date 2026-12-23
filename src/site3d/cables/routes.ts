import type { PortRef, Vec3 } from '../layout/site-layout';
import type { CableKind, CableRoute, ConnectorId } from './format';
import { add, along, cross, dist, dot, type P, sub, unit } from './path';
import type { Placement } from './ports';

/** Sockets of the building: the first one, and the step from one to the next, meters */
export interface SocketRow {
  readonly connector: ConnectorId;
  readonly first: Vec3;
  readonly step: Vec3;
  readonly out: Vec3;
  readonly count: number;
  /** Sockets in pairs: from the first of a pair to the second */
  readonly pair?: Vec3;
}

/** What the shells offer besides routes */
export interface Fittings {
  /** Fittings that cables are plugged into, by their name in the links (`room:Overhead outlets`) */
  readonly outlets: Readonly<Record<PortRef, SocketRow>>;
  /** Wall sockets where cables come out of a duct, by the id of the duct */
  readonly wallSockets: Readonly<Record<string, readonly SocketRow[]>>;
  /** Routes that lead outside, taken by every link to an `@` end or to a fitting without sockets */
  readonly exits: readonly string[];
}

/** Room for one cable, mm: a little more than the thickest signal cable */
export const LANE = 7.4;

export interface Way {
  readonly route: CableRoute;
  /** Station coordinates, mm */
  readonly path: readonly P[];
  readonly start: readonly number[];
  readonly length: number;
  readonly across: readonly P[];
  readonly up: readonly P[];
  /** Lanes side by side and on top of each other */
  readonly wide: number;
  readonly high: number;
}

/** A pass given as one point is this deep to each side, meters */
const HOLE = 0.02;

/** Direction through a one-point hole: along the main axis to the nearest point of a route that it joins, else front to back */
function holeWay(route: CableRoute, all: readonly CableRoute[]): Vec3 {
  const isJoined = (r: CableRoute): boolean => r !== route && r.on === route.on && Boolean(route.joins?.includes(r.id) || r.joins?.includes(route.id));
  const [at] = route.path;
  const steps = all.filter(isJoined).flatMap((r) => r.path.map((p) => sub(p, at)));
  const [step] = steps.sort((a, b) => dist(a, [0, 0, 0]) - dist(b, [0, 0, 0]));
  if (!step) {
    return [0, 0, 1];
  }
  const axis = step.reduce((best, v, i) => (Math.abs(v) > Math.abs(step[best]) ? i : best), 0);

  return [axis === 0 ? 1 : 0, axis === 1 ? 1 : 0, axis === 2 ? 1 : 0];
}

export function wayOf(route: CableRoute, placement: Placement, through: Vec3 = [0, 0, 1]): Way | undefined {
  const path: P[] = [];
  const [hole] = route.path;
  const drawn =
    route.type === 'pass' && route.path.length === 1 ? [-HOLE, HOLE].map((s): Vec3 => [hole[0] + through[0] * s, hole[1] + through[1] * s, hole[2] + through[2] * s]) : route.path;
  for (const p of drawn) {
    const q = route.on ? placement.place(route.on, p) : p;
    if (!q) {
      return undefined;
    }
    path.push([q[0] * 1000, q[1] * 1000, q[2] * 1000]);
  }
  if (path.length < 2) {
    return undefined;
  }
  const start = [0];
  const across: P[] = [];
  const up: P[] = [];
  const upright = route.on ? placement.place(route.on, [0, 0, 1]) : undefined;
  const origin = route.on ? placement.place(route.on, [0, 0, 0]) : undefined;
  const forward: P = upright && origin ? unit(sub(upright, origin)) : [0, 0, 1];
  for (let i = 1; i < path.length; i++) {
    start.push(start[i - 1] + dist(path[i], path[i - 1]));
    const d = unit(sub(path[i], path[i - 1]));
    const a = Math.abs(d[1]) > 0.9 ? forward : unit(cross(d, [0, 1, 0]));
    const flipped: P = a[0] + a[2] * 1.01 < 0 ? [-a[0], -a[1], -a[2]] : a;
    across.push(flipped);
    const u = unit(cross(flipped, d));
    up.push(Math.abs(d[1]) <= 0.9 && u[1] < 0 ? [-u[0], -u[1], -u[2]] : u);
  }
  const lanes = (m: number): number => Math.max(1, Math.floor((m * 1000) / LANE + 0.01));

  return { route, path, start, length: start[start.length - 1], across, up, wide: lanes(route.width), high: lanes(route.depth) };
}

export interface Lane {
  readonly w: number;
  readonly d: number;
}

const pieceAt = (way: Way, s: number): number => {
  let i = 0;
  while (i < way.path.length - 2 && s > way.start[i + 1]) {
    i++;
  }

  return i;
};

/** The point of a lane at a distance along the route. Outside the ends it goes straight on. */
export function lanePoint(way: Way, s: number, lane: Lane): P {
  const i = pieceAt(way, s);
  const d = unit(sub(way.path[i + 1], way.path[i]));

  return along(along(along(way.path[i], d, s - way.start[i]), way.across[i], lane.w), way.up[i], lane.d);
}

/** Corners of the lane between two distances along the route */
export function laneCorners(way: Way, from: number, to: number, lane: Lane): P[] {
  const middle: P[] = [];
  for (let i = 1; i < way.path.length - 1; i++) {
    const s = way.start[i];
    if (s <= Math.min(from, to) || s >= Math.max(from, to)) {
      continue;
    }
    // Where the two offset pieces meet
    const [a, b] = [i - 1, i];
    const da = unit(sub(way.path[i], way.path[a]));
    const pa = along(along(way.path[i], way.across[a], lane.w), way.up[a], lane.d);
    const pb = along(along(way.path[i], way.across[b], lane.w), way.up[b], lane.d);
    middle.push(along(pa, da, dot(sub(pb, pa), da)));
  }

  return from <= to ? middle : middle.reverse();
}

/** The nearest place of a route to a point: distance along it and distance to it */
export function nearest(way: Way, p: P, beyond = 0): { s: number; gap: number; at: P } {
  let best = { s: 0, gap: Number.POSITIVE_INFINITY, at: way.path[0] };
  for (let i = 0; i < way.path.length - 1; i++) {
    const d = unit(sub(way.path[i + 1], way.path[i]));
    const long = way.start[i + 1] - way.start[i];
    const [low, high] = [i === 0 ? -beyond : 0, i === way.path.length - 2 ? long + beyond : long];
    const t = Math.max(low, Math.min(high, dot(sub(p, way.path[i]), d)));
    const at = along(way.path[i], d, t);
    const gap = dist(at, p);
    if (gap < best.gap - 1e-6) {
      best = { s: way.start[i] + t, gap, at };
    }
  }

  return best;
}

/** Where two routes come closest, as distances along each */
export function meeting(a: Way, b: Way): { sa: number; sb: number; gap: number } {
  let best = { sa: 0, sb: 0, gap: Number.POSITIVE_INFINITY };
  const tryAt = (sa: number, sb: number, gap: number): void => {
    if (gap < best.gap - 1e-6) {
      best = { sa, sb, gap };
    }
  };
  for (const [i, p] of a.path.entries()) {
    const n = nearest(b, p);
    tryAt(a.start[i], n.s, n.gap);
  }
  for (const [i, p] of b.path.entries()) {
    const n = nearest(a, p);
    tryAt(n.s, b.start[i], n.gap);
  }

  return best;
}

interface Edge {
  readonly to: number;
  readonly cost: number;
}
export interface Visit {
  readonly way: Way;
  readonly from: number;
  readonly to: number;
}
/** A place to get on or off, and what it costs to get there */
export interface Access {
  readonly way: number;
  readonly s: number;
  readonly cost: number;
}

const TOUCHING = 60;
/** Going from one route to another costs as much as this many millimeters */
const CHANGE = 40;

/** The routes of a station as a graph: stops on every route, joined along it and at the places where routes meet */
export class RouteGraph {
  readonly ways: readonly Way[];
  private readonly stops_: { way: number; s: number }[] = [];
  private readonly joints_: { a: number; b: number; cost: number }[] = [];
  private readonly onWay_: number[][];

  constructor(routes: readonly CableRoute[], placement: Placement) {
    this.ways = routes.flatMap((r) => wayOf(r, placement, r.type === 'pass' && r.path.length === 1 ? holeWay(r, routes) : undefined) ?? []);
    this.onWay_ = this.ways.map(() => []);
    for (const [i, a] of this.ways.entries()) {
      for (let j = i + 1; j < this.ways.length; j++) {
        const b = this.ways[j];
        const joined = a.route.joins?.includes(b.route.id) || b.route.joins?.includes(a.route.id);
        const m = meeting(a, b);
        if (!joined && m.gap > TOUCHING) {
          continue;
        }
        this.joints_.push({ a: this.stop_(i, m.sa), b: this.stop_(j, m.sb), cost: CHANGE + m.gap });
      }
    }
  }

  private stop_(way: number, s: number): number {
    this.onWay_[way].push(this.stops_.length);

    return this.stops_.push({ way, s }) - 1;
  }

  /** The cheapest way over the routes that take this kind, or null */
  find(kind: CableKind, on: readonly Access[], off: readonly Access[]): Visit[] | null {
    const open = (w: number): boolean => this.ways[w].route.kinds.includes(kind);
    const n = this.stops_.length;
    const stops = [...this.stops_, ...on, ...off];
    const goal = stops.length;
    const edges: Edge[][] = Array.from({ length: goal + 1 }, () => []);
    const link = (a: number, b: number, cost: number): void => {
      edges[a].push({ to: b, cost });
      edges[b].push({ to: a, cost });
    };
    const perWay = this.onWay_.map((l) => [...l]);
    for (const [i, a] of [...on, ...off].entries()) {
      perWay[a.way].push(n + i);
    }
    for (const [w, list] of perWay.entries()) {
      if (!open(w)) {
        continue;
      }
      const sorted = [...list].sort((x, y) => stops[x].s - stops[y].s || x - y);
      for (let i = 1; i < sorted.length; i++) {
        link(sorted[i - 1], sorted[i], stops[sorted[i]].s - stops[sorted[i - 1]].s);
      }
    }
    for (const j of this.joints_) {
      if (open(stops[j.a].way) && open(stops[j.b].way)) {
        link(j.a, j.b, j.cost);
      }
    }
    const cost = new Array<number>(goal + 1).fill(Number.POSITIVE_INFINITY);
    const from = new Array<number>(goal + 1).fill(-1);
    const done = new Array<boolean>(goal + 1).fill(false);
    for (const [i, a] of on.entries()) {
      if (open(a.way)) {
        cost[n + i] = a.cost;
      }
    }
    for (const [i, a] of off.entries()) {
      edges[n + on.length + i].push({ to: goal, cost: a.cost });
    }
    for (;;) {
      let at = -1;
      for (let i = 0; i <= goal; i++) {
        if (!done[i] && cost[i] < Number.POSITIVE_INFINITY && (at < 0 || cost[i] < cost[at])) {
          at = i;
        }
      }
      if (at < 0) {
        return null;
      }
      if (at === goal) {
        break;
      }
      done[at] = true;
      for (const e of edges[at]) {
        if (cost[at] + e.cost >= cost[e.to] - 1e-9) {
          continue;
        }
        cost[e.to] = cost[at] + e.cost;
        from[e.to] = at;
      }
    }
    const visits: Visit[] = [];
    for (let at = from[goal]; at >= 0; at = from[at]) {
      const { way, s } = stops[at];
      const last = visits[0];
      if (last?.way === this.ways[way]) {
        visits[0] = { ...last, from: s };
      } else {
        visits.unshift({ way: this.ways[way], from: s, to: s });
      }
    }

    return visits;
  }
}

export const middleOf = (a: P, b: P): P => {
  const s = add(a, b);

  return [s[0] / 2, s[1] / 2, s[2] / 2];
};
