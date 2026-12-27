/**
 * What holds a cable on its way, and how the cables lie there: at the bottom of a tray or ladder, or drawn together by
 * the straps of a lacing. For drawing only; the lanes of the router stay as they are.
 */
import { add, dist, dot, type P, sub, unit } from './path';
import type { LaneUse, RoutedRun } from './route-cables';
import { lanePoint, nearest, type Way } from './routes';

/** Distance between two looks at how the cables of a route lie, mm. Every second one of a lacing has a strap. */
const SECTION = 125;
/** Cables of a lacing are strapped together in these groups */
const GROUPS: Readonly<Record<string, number>> = { lan: 0, fiber: 0, data: 0, usb: 0, control: 0, power: 2, dc: 2, ground: 3 };
const ROUNDS = 18;

/** A strap around a bundle: the middle of each cable in it, in mm */
export interface Strap {
  readonly along: P;
  readonly cables: readonly { readonly at: P; readonly radius: number }[];
}

/** The same number from 0 to 1 for the same words in every load */
export function chance(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ (text.codePointAt(i) ?? 0), 16777619);
  }
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);

  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

interface Disc {
  /** Where the router put it across the route */
  readonly lane: number;
  readonly id: string;
  readonly radius: number;
  readonly group: number;
  w: number;
  d: number;
}

interface Section {
  readonly s: number;
  readonly discs: ReadonlyMap<string, Disc>;
}

const directionAt = (way: Way, s: number): { i: number; d: P } => {
  let i = 0;
  while (i < way.path.length - 2 && s > way.start[i + 1]) {
    i++;
  }

  return { i, d: unit(sub(way.path[i + 1], way.path[i])) };
};

/** How the cables lie across one route, at places along it */
class Packing {
  readonly sections: Section[] = [];

  constructor(
    readonly way: Way,
    uses: readonly { id: string; kind: string; use: LaneUse }[]
  ) {
    const isLaced = way.route.type === 'lacing';
    const steps = Math.max(2, Math.round(way.length / SECTION));
    const middles = new Map<number, { w: number; d: number }>();
    if (isLaced) {
      for (const group of new Set(uses.map((u) => GROUPS[u.kind] ?? 1))) {
        const mine = uses.filter((u) => (GROUPS[u.kind] ?? 1) === group);
        middles.set(group, { w: mine.reduce((n, u) => n + u.use.w, 0) / mine.length, d: mine.reduce((n, u) => n + u.use.d, 0) / mine.length });
      }
    }
    let last = new Map<string, Disc>();
    for (let k = 0; k <= steps; k++) {
      const s = (way.length * k) / steps;
      const discs = uses
        .filter(({ use }) => use.from <= s + SECTION && use.to >= s - SECTION)
        .map(({ id, kind, use }): Disc => {
          const old = last.get(id);

          return { id, radius: use.radius, group: GROUPS[kind] ?? 1, lane: use.w, w: old?.w ?? use.w, d: old?.d ?? use.d };
        });
      const isUpright = Math.abs(directionAt(way, s).d[1]) > 0.5;
      settle(discs, way, isLaced ? middles : isUpright ? undefined : 'down', k);
      last = new Map(discs.map((d) => [d.id, d]));
      this.sections.push({ s, discs: last });
    }
  }

  /** Where a cable lies across the route */
  at(id: string, s: number): { w: number; d: number } | undefined {
    const n = this.sections.length - 1;
    const t = Math.max(0, Math.min(n - 1e-6, (s / this.way.length) * n));
    const i = Math.floor(t);
    const [a, b] = [this.sections[i].discs.get(id), this.sections[i + 1].discs.get(id)];
    if (!a || !b) {
      return a ?? b;
    }
    const f = t - i;
    const k = f * f * (3 - 2 * f);

    return { w: a.w + (b.w - a.w) * k, d: a.d + (b.d - a.d) * k };
  }
}

/** How far a laced cable lies from the middle of its group, mm: hand-laced cables change places along the way, each always at the same one */
const WANDER = 7;
/** Sections from one place to the next */
const SPAN = 5;
/** The same on a tray, where network cables are laid by hand one after the other and cross */
const STRAYS = 16;
const TRAY_SPAN = 2;

function wander(name: string, k: number, far = WANDER, span = SPAN): number {
  const at = k / span + chance(name);
  const n = Math.floor(at);
  const f = at - n;
  const [a, b] = [chance(`${name} ${n}`), chance(`${name} ${n + 1}`)];

  return (a + (b - a) * f * f * (3 - 2 * f) - 0.5) * 2 * far;
}

/** Lets the cables of one section fall to the bottom, or draws each group to its middle, until they only touch */
function settle(discs: Disc[], way: Way, how: ReadonlyMap<number, { w: number; d: number }> | 'down' | undefined, k: number): void {
  if (!how) {
    return;
  }
  const { route } = way;
  const isUpright = Math.abs(way.path[1][1] - way.path[0][1]) > 0.9 * dist(way.path[1], way.path[0]);
  const [halfWide, halfHigh] = (isUpright ? [route.depth, route.width] : [route.width, route.depth]).map((v) => v * 500);
  const drift = discs.map((c) => (chance(`${c.id} ${route.id} ${k >> 1}`) - 0.5) * 0.5);
  const aside = discs.map((c) => ({ w: wander(`${c.id} ${route.id} w`, k), d: wander(`${c.id} ${route.id} d`, k) }));
  const laid = discs.map((c) => (route.type === 'tray' && c.group === 0 ? c.lane + wander(`${c.id} ${route.id}`, k, STRAYS, TRAY_SPAN) : undefined));
  for (const [i, c] of discs.entries()) {
    if (laid[i] !== undefined) {
      // One above the other, so that they can change places before they fall
      c.d = -halfHigh + c.radius + chance(`${c.id} ${route.id} over`) * 2 * (halfHigh - c.radius);
    }
  }
  // After the first section the cables already lie almost right
  const rounds = k ? ROUNDS / 3 : ROUNDS;
  for (let round = 0; round < rounds; round++) {
    const ease = 1 - round / rounds;
    for (const [i, c] of discs.entries()) {
      if (how === 'down') {
        c.d -= 4.8 * ease;
        c.w += drift[i] + ((laid[i] ?? c.w) - c.w) * 0.4 * ease;
      } else {
        const to = how.get(c.group);
        c.w += ((to?.w ?? c.w) + aside[i].w - c.w) * 0.4 * ease;
        c.d += ((to?.d ?? c.d) + aside[i].d - c.d) * 0.4 * ease;
      }
    }
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < discs.length; i++) {
        for (let j = i + 1; j < discs.length; j++) {
          const [a, b] = [discs[i], discs[j]];
          const least = a.radius + b.radius + (a.group === b.group || how === 'down' ? 0.15 : 3);
          const [x, y] = [b.w - a.w, b.d - a.d];
          const gap = Math.hypot(x, y);
          if (gap >= least) {
            continue;
          }
          const push = (least - gap) / 2 / (gap || 1);
          a.w -= x * push;
          a.d -= (y || 0.01) * push;
          b.w += x * push;
          b.d += (y || 0.01) * push;
        }
      }
      for (const c of discs) {
        c.w = Math.max(-halfWide + c.radius, Math.min(halfWide - c.radius, c.w));
        c.d = Math.max(-halfHigh + c.radius, Math.min(halfHigh - c.radius, c.d));
      }
    }
  }
}

/** Length that a cable needs to come away from what carries it, mm */
const LEAVES: Readonly<Record<string, number>> = { lacing: 35, tray: 25, ladder: 25, floor: 20 };
/** How much sooner some of many network cables come away from the lacing than others, mm */
const SOONER = 90;
/** The least length that a cable lies along what carries it, and half of what is held where it only touches, mm */
const STEADY = 40;
const TOUCH = 6;
/** How far a cable may be from its lane and still count as in it, mm */
const ASIDE = 25;

export class Holders {
  private readonly ways_: ReadonlyMap<string, Way>;
  private readonly packs_ = new Map<string, Packing>();

  constructor(ways: readonly Way[], cables: readonly RoutedRun[]) {
    this.ways_ = new Map(ways.map((w) => [w.route.id, w]));
    const uses = new Map<string, { id: string; kind: string; use: LaneUse }[]>();
    for (const c of cables) {
      if (c.kind === 'waveguide') {
        continue;
      }
      for (const use of c.lanes) {
        const list = uses.get(use.route) ?? [];
        uses.set(use.route, list);
        list.push({ id: c.id, kind: c.kind, use });
      }
    }
    for (const [id, list] of uses) {
      const way = this.ways_.get(id);
      if (way && ['lacing', 'tray', 'ladder', 'floor'].includes(way.route.type)) {
        this.packs_.set(id, new Packing(way, list));
      }
    }
  }

  /** Where the points of a run are held, in the order of the points; undefined where the cable hangs free */
  hold(cable: RoutedRun, points: readonly P[], { bend, isNearPlug }: { readonly bend: number; readonly isNearPlug: readonly boolean[] }): (P | undefined)[] {
    const out = new Array<P | undefined>(points.length).fill(undefined);
    for (const use of cable.lanes) {
      const way = this.ways_.get(use.route);
      if (!way || way.route.type === 'duct') {
        // The mouth of a duct is where a run ends; that end is held anyway
        continue;
      }
      const kind = way.route.type;
      const leave = kind === 'pass' ? 0 : LEAVES[kind] + bend + (kind === 'lacing' && cable.kind === 'lan' ? SOONER * chance(`${cable.id} ${way.route.id}`) : 0);
      // Too short to lie along it: only its middle touches
      const middle = (use.from + use.to) / 2;
      const isShort = use.to - use.from < leave * 2 + STEADY;
      const [from, to] = isShort && leave ? [middle - TOUCH, middle + TOUCH] : [Math.max(0, use.from + leave), Math.min(way.length, use.to - leave)];
      const pack = this.packs_.get(use.route);
      for (const [i, p] of points.entries()) {
        if (out[i] || (isNearPlug[i] && kind !== 'pass')) {
          continue;
        }
        const { s, gap } = nearest(way, p);
        const lane = lanePoint(way, s, use);
        if (gap > Math.hypot(use.w, use.d) + 4 || s < from || s > to || dist(p, lane) > ASIDE) {
          continue;
        }
        if (way.start.some((c, k) => k > 0 && k < way.path.length - 1 && Math.abs(c - s) < bend + 15 + (kind === 'tray' && cable.kind === 'lan' ? STRAYS : 0))) {
          continue;
        }
        const there = pack?.at(cable.id, s);
        // Near a corner the router's lane is not quite the lane of the straight part; that difference stays
        out[i] = there ? add(p, sub(lanePoint(way, s, there), lane)) : p;
      }
    }

    return out;
  }

  /** The straps, at places where the cables around them are held */
  straps(isHeld: (cable: string, at: P) => boolean): Strap[] {
    return [...this.packs_.values()]
      .filter((p) => p.way.route.type === 'lacing')
      .flatMap(({ way, sections }) =>
        sections.flatMap(({ s, discs }, k) => {
          const isLevel = Math.abs(directionAt(way, s).d[1]) < 0.5;
          if (k % 2 === 0 && !(isLevel && sections.length < 4)) {
            return [];
          }
          const groups = new Map<number, Disc[]>();
          for (const d of discs.values()) {
            if (isHeld(d.id, lanePoint(way, s, d))) {
              groups.set(d.group, [...(groups.get(d.group) ?? []), d]);
            }
          }

          return [...groups.values()]
            .filter((g) => g.length > 1)
            .map((g): Strap => ({ along: directionAt(way, s).d, cables: g.map((d) => ({ at: lanePoint(way, s, d), radius: d.radius })) }));
        })
      );
  }
}

/** Corners of a tight band around the cables of a strap, mm, in the plane across them */
export function bandAround({ cables }: Strap, level: P, up: P, away: number): P[] {
  const [o] = cables;
  const flat = cables.flatMap(({ at, radius }) =>
    Array.from({ length: 12 }, (_, k): [number, number] => {
      const a = (k / 12) * Math.PI * 2;
      const d = sub(at, o.at);

      return [dot(d, level) + (radius + away) * Math.cos(a), dot(d, up) + (radius + away) * Math.sin(a)];
    })
  );
  flat.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: readonly [number, number][]): [number, number][] => {
    const line: [number, number][] = [];
    for (const p of list) {
      for (;;) {
        const [a, b] = [line[line.length - 2], line[line.length - 1]];
        if (!a || (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) {
          break;
        }
        line.pop();
      }
      line.push(p);
    }

    return line.slice(0, -1);
  };

  return [...half(flat), ...half([...flat].reverse())].map(([x, y]) => [
    o.at[0] + level[0] * x + up[0] * y,
    o.at[1] + level[1] * x + up[1] * y,
    o.at[2] + level[2] * x + up[2] * y,
  ]);
}
