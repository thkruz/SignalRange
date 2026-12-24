import type { CableFill, CableKind, CableLink, CableWarning, Fittings, RoutedCable, SiteLayout, SocketRow, Vec3 } from '../layout/site-layout';
import { CABLE_SPECS, FEED_RADIUS, flagName, WAVEGUIDE } from './cable-kinds';
import { NEVER_CABLED, type PlugSpec, plugFor } from './connectors';

export type { CableWarning } from '../layout/site-layout';

import { guideSides } from './guide';
import { along, bendThrough, type Corner, type Curve, cross, dist, dot, type P, sub, unit } from './path';
import { type Placement, partOf, type ResolvedPort, rackLookup } from './ports';
import { type Access, LANE, type Lane, laneCorners, lanePoint, middleOf, nearest, RouteGraph, type Visit, type Way } from './routes';
import { type Body, enters, Space, type Tube } from './space';

/** Two connectors in the same rack or on the same desk that are closer than this may be joined directly, meters */
export const JUMPER_LIMIT = 0.4;
/** Other cables than stacking and amplifier leads are laced, unless they stay on one part or are shorter than this, meters */
const LOOSE_LIMIT = 0.12;
/** How far a connector may be from a route, meters */
export const REACH_LIMIT = 1.3;
/** A meter off a route counts as this many on it */
const OFF_ROUTE = 8;
const TRIES = 160;
/** Rounds in which cables that got no free way swap places with others */
const REPAIRS = 2;
/** While things are being moved the picture has to keep up */
const LIVE_TRIES = 40;

export interface CableEnd {
  readonly at: Vec3;
  readonly out: Vec3;
  readonly plug: PlugSpec;
}

/** One visible piece. A cable in a closed duct is seen before it and after it. */
export interface CableRun {
  readonly points: readonly Vec3[];
  readonly ends: readonly CableEnd[];
}

export interface RoutedRun extends RoutedCable {
  readonly from: string;
  readonly to: string;
  readonly runs: readonly CableRun[];
  readonly radiusM: number;
  /** Smallest bend of the center line, meters */
  readonly bendM: number;
  /** Routes it lies on, in order, and the share of its length that is on them */
  readonly on: readonly string[];
  readonly onRoutes: number;
  readonly lanes: readonly LaneUse[];
  /** Place of the paper flag on cables that leave the rack */
  readonly flag?: { readonly at: Vec3; readonly text: string };
}

export interface CablePlan {
  readonly cables: readonly RoutedRun[];
  readonly warnings: readonly CableWarning[];
  /** Straps around the bundles in the lacing */
  readonly ties: readonly Tie[];
  readonly fill: CableFill;
}

/** A strap: its middle, the directions of its sides and their half lengths, meters */
export interface Tie {
  readonly at: Vec3;
  readonly across: Vec3;
  readonly up: Vec3;
  readonly wide: number;
  readonly high: number;
}

export interface CableInput {
  readonly layout: SiteLayout;
  readonly placement: Placement;
  readonly fittings: Fittings;
}

interface End {
  readonly ref: string;
  readonly at: P;
  readonly out: P;
  readonly plug: PlugSpec;
  readonly rack?: string;
}

interface Line {
  /** Where it lies on the routes, in the order of the visits that can be seen */
  readonly lanes?: readonly { readonly from: number; readonly to: number; readonly lane: Lane }[];
  readonly corners: Corner[];
  readonly ends: End[];
}
type Pick = <T>(stage: number, options: readonly T[]) => T;
type Draft = (pick: Pick) => Line[];

interface Attempt {
  readonly curves: readonly Curve[];
  readonly lines: readonly Line[];
  readonly tube: Tube;
  readonly penalty: number;
  readonly trouble: readonly number[];
}

interface Solved {
  readonly curves: readonly Curve[];
  readonly lines: readonly Line[];
  readonly tube: Tube;
  readonly extra: number;
  readonly chosen: readonly number[];
  readonly penalty: number;
}

const mm = (v: Vec3): P => [v[0] * 1000, v[1] * 1000, v[2] * 1000];
const m = (v: P): Vec3 => [v[0] / 1000, v[1] / 1000, v[2] / 1000];

/** Small shifts up and down, so that cables of one row do not lie in each other's way; nearest first */
const SHIFTS = [0, -7.5, 7.5, -15, 15, -22.5, 22.5];
/** How a cable leaves a connector: straight out until it is level with its lane, or slanting toward it */
const TAILS = [...[0, 1, 2, 3].flatMap((back) => SHIFTS.map((up) => ({ back: back * 7, up, isStraight: false }))), ...SHIFTS.map((up) => ({ back: 0, up, isStraight: true }))].sort(
  (a, b) => a.back + Math.abs(a.up) - (b.back + Math.abs(b.up)) || Number(b.isStraight) - Number(a.isStraight)
);
const CROSSINGS = SHIFTS.flatMap((up) => [true, false].map((isStraight) => ({ up, isStraight })));

/**
 * Lays the cables of a station again and again while things are moved. Cables that are not touched by a move stay as
 * they are, also when a better lane has become free. So the lanes can depend on the moves before; `routeCables` gives
 * the same cables for the same layout every time.
 */
export class CableRouter {
  private readonly known_ = new Map<string, Known>();
  private ways_ = new Map<string, string>();
  private bodies_ = new Map<string, string>();
  /** Cables laid anew in the last call; the others are the same objects as before */
  changed: ReadonlySet<string> = new Set();

  route(input: CableInput): CablePlan {
    const graph = new RouteGraph(input.layout.routes, input.placement);
    const job = new Job(input, graph);
    const ways = new Map(graph.ways.map((w) => [w.route.id, JSON.stringify([w.route, w.path, input.fittings.wallSockets[w.route.id]])]));
    const bodies = new Map(input.placement.bodies.map((k) => [k.key, JSON.stringify([k.low, k.high])]));
    const movedWays = differing(this.ways_, ways);
    const movedKinds = new Set([...movedWays].flatMap((id) => graph.ways.find((w) => w.route.id === id)?.route.kinds ?? []));
    const movedParts = differing(this.bodies_, bodies);
    const newBodies = input.placement.bodies.filter((k) => movedParts.has(k.key) && !k.key.endsWith(' front'));
    this.ways_ = ways;
    this.bodies_ = bodies;
    const seen = new Set<string>();
    const work = job.links.flatMap((link) => {
      const ends = job.prepare(link);
      if (!ends) {
        return [];
      }
      seen.add(link.id);
      const signature = JSON.stringify([link, ends.a, ends.b]);
      const old = this.known_.get(link.id);
      const isKept =
        old?.signature === signature &&
        !old.lanes.some((l) => movedWays.has(l.route)) &&
        !isIn(old.solved.tube, newBodies) &&
        (!movedKinds.has(link.kind) || job.visitsKey(link, ends) === old.visits);

      return [{ link, ends, signature, old, isKept }];
    });
    for (const id of this.known_.keys()) {
      if (!seen.has(id)) {
        this.known_.delete(id);
      }
    }
    // Those that stay are there first; the others find their way between them
    for (const { link, old, isKept } of work) {
      if (old && isKept) {
        job.place(old.solved.tube, link.kind);
      }
    }
    const isLive = work.some((w) => w.isKept);
    const changed = new Set<string>();
    const lay = (w: (typeof work)[number], tries: number, start?: readonly number[]): Known => {
      const entry = { signature: w.signature, visits: job.visitsKey(w.link, w.ends), ...job.lay(w.link, w.ends, tries, start) };
      this.known_.set(w.link.id, entry);
      job.place(entry.solved.tube, w.link.kind);

      return entry;
    };
    for (const w of work) {
      if (w.isKept) {
        continue;
      }
      lay(w, isLive ? LIVE_TRIES : TRIES, w.old?.solved.chosen);
      changed.add(w.link.id);
    }
    if (!isLive) {
      this.repair_(job, work, lay);
    }
    const plan = work.flatMap(({ link }) => this.known_.get(link.id) ?? []);
    this.changed = changed;

    const uses = plan.flatMap((k) => k.lanes);

    return {
      cables: plan.map((k) => k.run),
      warnings: [
        ...plan.flatMap((k) => k.warnings),
        ...overlaps(
          plan.map((k) => ({ kind: k.run.kind, tube: k.solved.tube })),
          input.placement.bodies
        ),
      ],
      fill: fillOf(graph.ways, uses),
      ties: tiesOf(graph.ways, uses),
    };
  }

  /** Where a cable found no free way, it goes first and the ones it runs into look for another. Kept only when that is better. */
  private repair_<W extends Work>(job: Job, work: readonly W[], lay: (w: W, tries: number, start?: readonly number[]) => Known): void {
    const byId = new Map(work.map((w) => [w.link.id, w]));
    for (let round = 0; round < REPAIRS; round++) {
      for (const w of work) {
        const mine = this.known_.get(w.link.id);
        if (!mine || mine.solved.penalty === 0 || w.link.kind === 'waveguide') {
          continue;
        }
        const group = [w, ...job.conflicts(mine.solved.tube).flatMap((id) => byId.get(id) ?? [])].filter((g) => g.link.kind !== 'waveguide');
        const before = group.flatMap((g) => this.known_.get(g.link.id) ?? []);
        for (const k of before) {
          job.take(k.solved.tube);
        }
        const after = group.map((g, i) => lay(g, TRIES, round ? undefined : before[i].solved.chosen));
        const sum = (all: readonly Known[]): number => all.reduce((n, k) => n + k.solved.penalty, 0);
        if (sum(after) < sum(before)) {
          continue;
        }
        for (const k of after) {
          job.take(k.solved.tube);
        }
        for (const [i, k] of before.entries()) {
          this.known_.set(group[i].link.id, k);
          job.place(k.solved.tube, group[i].link.kind);
        }
      }
    }
  }
}

interface Work {
  readonly link: CableLink;
}

interface Known {
  readonly signature: string;
  readonly visits: string;
  readonly run: RoutedRun;
  readonly solved: Solved;
  readonly warnings: readonly CableWarning[];
  readonly lanes: readonly LaneUse[];
}

function differing(before: ReadonlyMap<string, string>, now: ReadonlyMap<string, string>): Set<string> {
  const ids = new Set([...before.keys(), ...now.keys()]);

  return new Set([...ids].filter((id) => before.get(id) !== now.get(id)));
}

/** Every pair of cables that touch or pass through each other, and every cable that goes into a body, as they ended up */
function overlaps(laid: readonly { kind: CableKind; tube: Tube }[], bodies: readonly Body[]): CableWarning[] {
  const space = new Space();
  const found: CableWarning[] = [];
  for (const { kind, tube } of laid) {
    const tubes = tubesOf(tube, kind);
    const hit = new Set<string>([tube.id]);
    const into = new Set<string>();
    for (const t of tubes) {
      for (let i = 1; i < t.points.length; i++) {
        space.touching(t.points[i - 1], t.points[i], t.radius, t.shared, hit);
        // The pieces at the two ends go into the parts that the cable is plugged into
        if (i > 1 && i < t.points.length - 1) {
          for (const k of bodies) {
            if (!k.key.endsWith(' front') && enters(k, t.points[i - 1], t.points[i], t.radius - 1)) {
              into.add(k.key);
            }
          }
        }
      }
    }
    hit.delete(tube.id);
    for (const other of hit) {
      found.push({ cable: tube.id, other, reason: `${tube.id} and ${other} touch or pass through each other` });
    }
    for (const other of into) {
      found.push({ cable: tube.id, other, reason: `${tube.id} goes into ${other}` });
    }
    for (const t of tubes) {
      space.add(t);
    }
  }

  return found;
}

/** A waveguide is wide and flat: three thin tubes side by side */
export function tubesOf(tube: Tube, kind: CableKind): Tube[] {
  if (kind !== 'waveguide') {
    return [tube];
  }
  const flat = guideSides(tube.points);
  const aside = (WAVEGUIDE.wide - WAVEGUIDE.narrow) / 2;

  return [-aside, 0, aside].map((w) => ({ ...tube, radius: WAVEGUIDE.narrow / 2, points: tube.points.map((p, i) => along(p, flat[i], w)) }));
}

/** Lays every cable of a station over its routes. The same input always gives the same cables. */
export const routeCables = (input: CableInput): CablePlan => new CableRouter().route(input);

/** Where a cable lies on a route. Distances along it and lane in mm. */
export interface LaneUse {
  readonly route: string;
  readonly w: number;
  readonly d: number;
  readonly from: number;
  readonly to: number;
  readonly radius: number;
}

const TIE_STEP = 180;

function tiesOf(ways: readonly Way[], uses: readonly LaneUse[]): Tie[] {
  return ways
    .filter((w) => w.route.type === 'lacing')
    .flatMap((way) => {
      const ties: Tie[] = [];
      for (let s = TIE_STEP / 2; s < way.length; s += TIE_STEP) {
        const here = uses.filter((u) => u.route === way.route.id && u.from < s - 25 && u.to > s + 25);
        if (here.length < 2) {
          continue;
        }
        const [w0, w1] = [Math.min(...here.map((u) => u.w - u.radius)), Math.max(...here.map((u) => u.w + u.radius))];
        const [d0, d1] = [Math.min(...here.map((u) => u.d - u.radius)), Math.max(...here.map((u) => u.d + u.radius))];
        ties.push({ at: m(lanePoint(way, s, { w: (w0 + w1) / 2, d: (d0 + d1) / 2 })), across: way.across[0], up: way.up[0], wide: (w1 - w0) / 2000, high: (d1 - d0) / 2000 });
      }

      return ties;
    });
}

function fillOf(ways: readonly Way[], uses: readonly LaneUse[]): Record<string, number> {
  const fill: Record<string, number> = {};
  for (const w of ways) {
    const here = uses.filter((u) => u.route === w.route.id);
    let most = 0;
    for (const u of here) {
      const at = (u.from + u.to) / 2;
      most = Math.max(
        most,
        here.reduce((sum, o) => (o.from <= at && o.to >= at ? sum + Math.PI * o.radius ** 2 : sum), 0)
      );
    }
    fill[w.route.id] = Math.round((most / (w.route.width * w.route.depth * 1e6)) * 1000) / 10;
  }

  return fill;
}

const isIn = ({ points, radius }: Tube, bodies: readonly Body[]): boolean =>
  bodies.length > 0 && points.some((p, i) => i > 1 && i < points.length - 1 && bodies.some((k) => enters(k, points[i - 1], p, radius - 1)));

interface Prepared {
  readonly a: End | null;
  readonly b: End | null;
  readonly bodies: readonly Body[];
}

class Job {
  readonly space = new Space();
  readonly links: readonly CableLink[];
  private readonly sockets_ = new Map<string, number>();
  private readonly rackOf_: (part: string) => string | undefined;
  private readonly ranks_ = new Map<string, number>();

  constructor(
    private readonly input_: CableInput,
    private readonly graph_: RouteGraph
  ) {
    this.rackOf_ = rackLookup(input_.layout);
    // Rigid and thick ones first: the others can go around them
    const order = (l: CableLink): number => ['waveguide', 'dc', 'stack'].indexOf(l.kind) >>> 0;
    this.links = input_.layout.cables
      .map((l, i) => ({ l, i }))
      .sort((x, y) => order(x.l) - order(y.l) || x.i - y.i)
      .map(({ l }) => l);
    const counts = new Map<string, number>();
    for (const l of this.links) {
      const group = CABLE_SPECS[l.kind].side + (l.kind === 'power' ? 'mains' : '');
      this.ranks_.set(l.id, counts.get(group) ?? 0);
      counts.set(group, (counts.get(group) ?? 0) + 1);
    }
  }

  private socket_(row: SocketRow, name: string): End {
    const n = this.sockets_.get(name) ?? 0;
    this.sockets_.set(name, n + 1);
    const i = n % row.count;
    const steps = row.pair ? Math.floor(i / 2) : i;
    const at = along(mm(row.first), mm(row.step), steps);

    return { ref: `${name} ${i}`, at: row.pair && i % 2 ? along(at, mm(row.pair), 1) : at, out: row.out, plug: plugFor(row.connector, 'socket', name) };
  }

  private end_(ref: string): End | 'fitting' | 'outside' | 'none' {
    if (ref.startsWith('@')) {
      return 'outside';
    }
    const row = this.input_.fittings.outlets[ref];
    if (row) {
      return this.socket_(row, ref);
    }
    const port: ResolvedPort | undefined = this.input_.placement.port(ref);
    if (port && NEVER_CABLED.has(port.connector)) {
      return 'fitting';
    }
    if (port) {
      return { ref, at: mm(port.at), out: unit(port.out), plug: plugFor(port.connector, port.gender, ref), rack: this.rackOf_(partOf(ref)) };
    }

    return ref.includes(':') ? 'fitting' : 'none';
  }

  /** Two leads on one power connector: the contacts are side by side */
  private lead_(end: End | string, link: CableLink): End | string {
    if (typeof end === 'string' || link.kind !== 'dc') {
      return end;
    }
    const same = this.links.filter((l) => l.kind === 'dc' && (l.from === end.ref || l.to === end.ref));
    if (same.length < 2) {
      return end;
    }
    const level = unit(cross([0, 1, 0], end.out));

    return { ...end, at: along(end.at, level, (same.indexOf(link) - (same.length - 1) / 2) * LEADS) };
  }

  /** Works out both ends. Null for links that no cable in these rooms belongs to: outside, in the walls, or by radio. */
  prepare(link: CableLink): Prepared | null {
    const isPart = (ref: string): boolean => !ref.startsWith('@') && !(ref in this.input_.fittings.outlets) && this.input_.placement.port(ref) !== undefined;
    if (!isPart(link.from) && !isPart(link.to)) {
      return null;
    }
    const [a, b] = [this.lead_(this.end_(link.from), link), this.lead_(this.end_(link.to), link)];
    if (a === 'none' || b === 'none') {
      return null;
    }
    const [from, to] = [typeof a === 'string' ? null : a, typeof b === 'string' ? null : b];
    if (!from && !to) {
      return null;
    }
    // Only what is near the connectors can be in the way of the pieces that are off the routes
    const reach = REACH_LIMIT * 1000;
    const bodies = this.input_.placement.bodies.filter((k) => [from, to].some((e) => e && [0, 1, 2].every((i) => e.at[i] > k.low[i] - reach && e.at[i] < k.high[i] + reach)));

    return { a: from, b: to, bodies };
  }

  private visits_(link: CableLink, { a, b, bodies }: Prepared, radius: number): Visit[] | null {
    return this.graph_.find(link.kind, a ? this.access_(a, link, bodies, radius) : this.exits_(link), b ? this.access_(b, link, bodies, radius) : this.exits_(link));
  }

  /** Which routes a cable takes, to see whether a moved route makes a difference to it */
  visitsKey(link: CableLink, plan: Prepared): string {
    if (link.kind === 'waveguide' || (plan.a && plan.b && this.isJumper_(link, plan.a, plan.b))) {
      return '';
    }

    return (this.visits_(link, plan, CABLE_SPECS[link.kind].radius) ?? []).map((v) => `${v.way.route.id} ${Math.round(v.from)} ${Math.round(v.to)}`).join('|');
  }

  private readonly placed_ = new Map<Tube, Tube[]>();

  place(tube: Tube, kind: CableKind): void {
    const tubes = tubesOf(tube, kind).map((t) => ({ ...t }));
    this.placed_.set(tube, tubes);
    for (const t of tubes) {
      this.space.add(t);
    }
  }

  take(tube: Tube): void {
    for (const t of this.placed_.get(tube) ?? []) {
      this.space.remove(t);
    }
  }

  /** Cables that this one runs into, itself left out */
  conflicts({ id, points, radius, shared }: Tube): string[] {
    const found = new Set([id]);
    for (let i = 1; i < points.length; i++) {
      this.space.touching(points[i - 1], points[i], radius, shared, found);
    }
    found.delete(id);

    return [...found];
  }

  /** @param start The choices it had before, so that it stays close to where it was */
  lay(link: CableLink, plan: Prepared, tries: number, start: readonly number[] = []): { run: RoutedRun; solved: Solved; warnings: CableWarning[]; lanes: LaneUse[] } {
    const spec = CABLE_SPECS[link.kind];
    const isFeed = link.kind === 'power' && [link.from, link.to].some((r) => r in this.input_.fittings.outlets && r.startsWith('room:Over'));
    const radius = isFeed ? FEED_RADIUS : spec.radius;
    const warnings: CableWarning[] = [];
    const warn = (reason: string): void => {
      warnings.push({ cable: link.id, reason });
    };
    const { a, b } = plan;
    let visits: Visit[] | null = null;
    let draft: Draft;
    let extra = { length: 0 };
    let through: ReadonlySet<string> = new Set();
    const isJumper = a && b && this.isJumper_(link, a, b);
    if (link.kind === 'waveguide') {
      const wall = this.exit_(link, a ?? b);
      const built = this.guideWay_(a ?? b, a && b);
      const ends = [a, b].filter((e) => e !== null);
      draft = built ? () => [{ corners: built.map((at) => ({ at, stage: 0 })), ends }] : (pick) => [{ corners: aside(rigid(a, b, wall), a, b, pick(1, DETOURS)), ends }];
    } else if (a && b && isJumper) {
      draft = direct(a, b, spec.bend, link.via);
    } else {
      visits = this.visits_(link, plan, radius);
      if (visits) {
        const over = this.overRoutes_(link, a, b, visits, plan.bodies, radius);
        draft = over.draft;
        extra = over;
        through = new Set(visits.flatMap((v) => (v.way.route.type === 'pass' && v.way.route.on ? [v.way.route.on] : [])));
      } else {
        const reached = (e: End | null): boolean => !e || this.access_(e, link, plan.bodies, radius).length > 0;
        const far = [a, b].filter((e) => !reached(e)).map((e) => e?.ref);
        warn(
          far.length
            ? `no route for ${link.kind} cables can be reached from ${far.join(' and ')}, so it goes straight`
            : `the routes for ${link.kind} cables do not join its two ends, so it goes straight`
        );
        const only = (a ?? b) as End;
        draft = a && b ? direct(a, b, spec.bend, link.via) : () => [{ corners: [only.at, along(only.at, only.out, 150)].map((at) => ({ at, stage: 0 })), ends: [only] }];
      }
    }
    const solved = this.solve_(
      link,
      draft,
      radius,
      spec.bend,
      { ...plan, bodies: plan.bodies.filter((k) => !through.has(k.key) && !k.key.endsWith(' front')) },
      extra,
      start,
      tries
    );
    let least = spec.bend;
    for (const c of solved.curves) {
      for (const t of c.tight) {
        least = Math.min(least, t.radius);
      }
    }
    if (least < spec.bend * 0.8) {
      warn(`a bend of ${Math.round(least)} mm is tighter than the ${spec.bend} mm it can take`);
    }
    const visible = solved.curves.reduce((sum, c) => sum + c.length, 0);
    const used = solved.lines.flatMap((l) => l.lanes ?? []);
    let k = 0;
    const lanes = (visits ?? []).map((v): LaneUse => {
      const seen = v.way.route.type === 'duct' ? { from: Math.min(v.from, v.to), to: Math.max(v.from, v.to), lane: { w: 0, d: 0 } } : used[k++];

      return { route: v.way.route.id, w: seen.lane.w, d: seen.lane.d, from: seen.from, to: seen.to, radius };
    });
    const length = visible + extra.length;
    const runs = solved.curves.map((c, i) => ({ points: c.points.map(m), ends: solved.lines[i].ends.map((e) => ({ at: m(e.at), out: e.out, plug: e.plug })) }));
    const flag = visits?.some((v) => v.way.route.type === 'ladder') ? this.flag_(link, visits, solved) : undefined;
    const run: RoutedRun = {
      id: link.id,
      kind: link.kind,
      from: link.from,
      to: link.to,
      points: runs.flatMap((r) => r.points),
      lengthM: length / 1000,
      runs,
      radiusM: radius / 1000,
      bendM: least / 1000,
      on: (visits ?? []).map((v) => v.way.route.id),
      onRoutes: length ? lanes.reduce((s, l) => s + l.to - l.from, 0) / length : 0,
      lanes,
      flag,
    };

    return { run, solved, warnings, lanes };
  }

  private flag_(link: CableLink, visits: readonly Visit[], solved: Solved): RoutedRun['flag'] {
    const roof = visits.find((v) => v.way.route.type === 'pass' && Math.abs(v.way.path[0][1] - v.way.path[1][1]) > 30);
    const inside = this.rackOf_(partOf(link.from)) ? link.from : link.to;
    if (!roof) {
      return undefined;
    }
    const want = roof.way.path[1][1] + 55 + 9 * ((this.ranks_.get(link.id) ?? 0) % 9);
    for (const c of solved.curves) {
      for (let i = 1; i < c.points.length; i++) {
        const [p, q] = [c.points[i - 1], c.points[i]];
        if ((p[1] - want) * (q[1] - want) > 0 || Math.abs(q[1] - p[1]) < 5) {
          continue;
        }

        return { at: m(along(p, sub(q, p), (want - p[1]) / (q[1] - p[1]))), text: flagName(partOf(inside)) };
      }
    }

    return undefined;
  }

  private isJumper_(link: CableLink, a: End, b: End): boolean {
    const apart = dist(a.at, b.at) / 1000;
    if (apart > JUMPER_LIMIT) {
      return false;
    }
    if (a.rack !== b.rack) {
      return false;
    }
    if (!a.rack) {
      return true;
    }
    const isLead = link.kind === 'stack' || link.kind === 'dc';

    return isLead || apart < LOOSE_LIMIT || partOf(a.ref) === partOf(b.ref) || (!!this.shelfOf_(a) && this.shelfOf_(a) === this.shelfOf_(b));
  }

  private shelfOf_(e: End): string | undefined {
    const on = this.input_.layout.items.find((i) => i.part === partOf(e.ref))?.on;

    return on === e.rack ? undefined : on;
  }

  private exits_(link: CableLink): Access[] {
    return this.graph_.ways.flatMap((w, i) => (this.input_.fittings.exits.includes(w.route.id) && w.route.kinds.includes(link.kind) ? [{ way: i, s: w.length, cost: 0 }] : []));
  }

  /** A waveguide to the outside ends at the wall where the ladder does */
  private exit_(link: CableLink, end: End | null): P {
    const way = this.graph_.ways.find((w) => this.input_.fittings.exits.includes(w.route.id));
    const wall = way?.path[way.path.length - 1] ?? [0, 0, 0];

    return end && link.kind === 'waveguide' ? [wall[0], end.at[1], end.at[2]] : wall;
  }

  /** A waveguide to the outside follows the duct that starts at its flange, if the room has one */
  private guideWay_(end: End | null, other: End | null): readonly P[] | null {
    const way = end && !other && this.graph_.ways.find((w) => w.route.type === 'duct' && w.route.kinds.includes('waveguide') && dist(w.path[0], end.at) < GUIDE_START);

    return way ? [end.at, ...way.path.slice(1)] : null;
  }

  /** Where a cable from this connector can get on the routes */
  private access_(e: End, link: CableLink, bodies: readonly Body[], radius: number): Access[] {
    const { bend } = CABLE_SPECS[link.kind];
    const out = stub(e, bend);

    return this.graph_.ways.flatMap((way, i): Access[] => {
      if (!way.route.kinds.includes(link.kind)) {
        return [];
      }
      if (way.route.type === 'duct') {
        const row = this.socketRow_(way.route.id, link);
        if (!row) {
          return [];
        }
        const gap = dist(mm(row.first), out);

        return gap > REACH_LIMIT * 1000 ? [] : [{ way: i, s: nearest(way, mm(row.first)).s, cost: gap * OFF_ROUTE }];
      }
      const n = nearest(way, out, way.route.type === 'pass' ? 40 : 0);
      // From inside a rack, a hole in its roof is reached by way of the lacing
      const isRoof = way.route.type === 'pass' && way.route.on === e.rack;
      if ((e.rack && isRoof) || n.gap > REACH_LIMIT * 1000) {
        return [];
      }
      const around = clearWay(out, n.at, e, bodies, radius);
      if (!around) {
        return [];
      }
      let far = 0;
      let last = out;
      for (const p of [...around, n.at]) {
        far += dist(last, p);
        last = p;
      }

      return [{ way: i, s: n.s, cost: far * OFF_ROUTE }];
    });
  }

  /** The cable along its routes. What it can still choose: its lane on each, and how it leaves each connector. */
  private overRoutes_(link: CableLink, a: End | null, b: End | null, visits: readonly Visit[], bodies: readonly Body[], radius: number): { draft: Draft; length: number } {
    const { bend } = CABLE_SPECS[link.kind];
    const rank = this.ranks_.get(link.id) ?? 0;
    const sections: { visits: Visit[]; from: End | null; to: End | null }[] = [{ visits: [], from: a, to: b }];
    let hidden = 0;
    let duct: Visit | null = null;
    for (const v of visits) {
      if (v.way.route.type === 'duct') {
        hidden += Math.abs(v.to - v.from);
        duct = v;
        continue;
      }
      if (duct) {
        sections[sections.length - 1].to = null;
        sections.push({ visits: [], from: this.wallSocket_(duct, link), to: b });
        duct = null;
      }
      sections[sections.length - 1].visits.push(v);
    }
    if (duct && b) {
      sections[sections.length - 1].to = null;
      sections.push({ visits: [], from: this.wallSocket_(duct, link), to: b });
    }
    const draft: Draft = (pick) => {
      let stage = 1;

      return sections
        .filter((s) => s.visits.length || (s.from && s.to))
        .map((s, k) => {
          if (!s.visits.length && s.from && s.to) {
            return direct(s.from, s.to, bend)((n, o) => pick(stage + n, o))[0];
          }
          const line = this.section_(s, k === 0 ? link.via : undefined, stage, pick, { bend, radius, rank, bodies });
          stage += 2 * s.visits.length + 2;

          return line;
        });
    };

    return { draft, length: hidden };
  }

  private socketRow_(duct: string, link: CableLink): SocketRow | undefined {
    return this.input_.fittings.wallSockets[duct]?.find((r) => (r.connector === 'rj45') === (link.kind === 'lan'));
  }

  private wallSocket_(duct: Visit, link: CableLink): End | null {
    const row = this.socketRow_(duct.way.route.id, link);

    return row ? this.socket_(row, `${duct.way.route.id} ${row.connector}`) : null;
  }

  private section_(
    s: { visits: readonly Visit[]; from: End | null; to: End | null },
    via: readonly Vec3[] | undefined,
    first: number,
    pick: Pick,
    how: { bend: number; radius: number; rank: number; bodies: readonly Body[] }
  ): Line {
    const { bend, radius, rank, bodies } = how;
    const tail = (e: End | null, stage: number): { at: P; up: number; isStraight: boolean } | null => {
      if (!e) {
        return null;
      }
      const t = pick(stage, TAILS);

      return { at: stub(e, bend + t.back), up: t.up, isStraight: t.isStraight };
    };
    const n = s.visits.length;
    const [ta, tb] = [tail(s.from, first), tail(s.to, first + 1)];
    const stages = s.visits.map((_, i) => first + 2 + i);
    const lanes: Lane[] = new Array(n);
    // Long routes choose first; a hole is then taken where the cable comes from or goes to
    for (const [i, v] of s.visits.entries()) {
      if (v.way.route.type === 'pass') {
        continue;
      }
      const before = s.visits[i - 1];
      const isOwn = !lanes[i - 1] || v.way.route.type === 'lacing' || v.way.route.type === 'ladder';
      lanes[i] = pick(stages[i], isOwn ? lanesOf(v.way, rank) : lanesNear(v, around(before, lanes[i - 1], v)));
    }
    for (const [i, v] of s.visits.entries()) {
      if (v.way.route.type !== 'pass') {
        continue;
      }
      const next = s.visits[i + 1];
      const before = s.visits[i - 1];
      let toward = ta?.at ?? tb?.at ?? v.way.path[0];
      if (next?.way.route.type === 'ladder') {
        toward = lanePoint(next.way, next.from, lanes[i + 1]);
      } else if (before?.way.route.type === 'ladder') {
        toward = lanePoint(before.way, before.to, lanes[i - 1]);
      }
      lanes[i] = pick(stages[i], holesOf(v.way, toward));
    }
    const into: number[] = [];
    const from: number[] = [];
    for (const [i, v] of s.visits.entries()) {
      const beyond = v.way.route.type === 'pass' ? 60 : 0;
      const near = (p: P, up: number): number => nearest(v.way, [p[0], p[1] + up, p[2]], beyond).s;
      if (i === 0) {
        into[0] = ta ? near(ta.at, ta.up) : v.from;
      }
      if (i === n - 1) {
        from[i] = tb ? near(tb.at, tb.up) : v.to;
      }
      const next = s.visits[i + 1];
      if (next) {
        // A little higher or lower on a lacing, where many come through the same hole
        const isUp = next.way.route.type === 'lacing';
        const cross = isUp || v.way.route.type === 'lacing' ? pick(first + 2 + n + i, CROSSINGS) : CROSSINGS[0];
        [from[i], into[i + 1]] = change(v, lanes[i], next, lanes[i + 1], cross.isStraight);
        if (isUp) {
          into[i + 1] += cross.up;
        } else {
          from[i] += cross.up;
        }
      }
    }
    const corners: Corner[] = [];
    const put = (at: P, stage: number): void => {
      corners.push({ at, stage });
    };
    if (s.from && ta) {
      put(s.from.at, 0);
      put(ta.at, first);
      const p = lanePoint(s.visits[0].way, into[0], lanes[0]);
      for (const c of viaCorners(ta.at, via, p, bend)) {
        put(c, 0);
      }
      if (!via?.length) {
        for (const c of toLane(corners, s.from, p, bodies, radius, ta.isStraight)) {
          put(c, first);
        }
      }
    }
    for (const [i, v] of s.visits.entries()) {
      put(lanePoint(v.way, into[i], lanes[i]), stages[i]);
      for (const p of laneCorners(v.way, into[i], from[i], lanes[i])) {
        put(p, stages[i]);
      }
      const last = tb ? first + 1 : stages[i];
      put(lanePoint(v.way, from[i], lanes[i]), i < n - 1 ? stages[i + 1] : last);
    }
    if (s.to && tb) {
      const p = lanePoint(s.visits[n - 1].way, from[n - 1], lanes[n - 1]);
      if (!s.from) {
        for (const c of viaCorners(p, via, tb.at, bend)) {
          put(c, 0);
        }
      }
      const last: Corner[] = [
        { at: s.to.at, stage: 0 },
        { at: tb.at, stage: first + 1 },
      ];
      const between = toLane(last, s.to, p, bodies, radius, tb.isStraight);
      for (const c of between.reverse()) {
        put(c, first + 1);
      }
      corners.push(...last.reverse());
    }

    const lanesUsed = s.visits.map((_, i) => ({ from: Math.min(into[i], from[i]), to: Math.max(into[i], from[i]), lane: lanes[i] }));

    return { lanes: lanesUsed, corners: loosen(corners, bend), ends: [s.from, s.to].filter((e) => e !== null) };
  }

  /** Tries the choices of a draft until nothing is in the way. Always changes the choice that is most in the way. */
  private solve_(link: CableLink, draft: Draft, radius: number, bend: number, plan: Prepared, extra: { length: number }, start: readonly number[], most: number): Solved {
    const chosen: number[] = [...start];
    const sizes: number[] = [];
    const shared = [plan.a, plan.b].flatMap((e) => (e ? [e.at] : []));
    const pick: Pick = (stage, options) => {
      sizes[stage] = options.length;

      return options[(chosen[stage] ?? 0) % options.length];
    };
    const isGuide = link.kind === 'waveguide';
    const attempt = (limit: number): Attempt | null => {
      const lines = draft(pick);
      const curves = lines.map((l) => bendThrough(l.corners, bend));
      const trouble: number[] = [];
      let penalty = 0;
      const blame = (stage: number, much: number): void => {
        penalty += much;
        trouble[stage] = (trouble[stage] ?? 0) + much;
      };
      const points = curves.flatMap((c) => c.points);
      for (const c of curves) {
        for (const t of c.tight) {
          blame(t.stage, 3 + 10 * (1 - t.radius / bend));
        }
        if (penalty >= limit) {
          return null;
        }
        for (let i = 1; i < c.points.length; i++) {
          if (penalty >= limit) {
            return null;
          }
          const found = new Set<string>();
          const [p, q] = [c.points[i - 1], c.points[i]];
          if (!isGuide) {
            this.space.touching(p, q, radius, shared, found);
          }
          if (found.size) {
            blame(c.stages[i - 1], found.size * 2);
          }
          if (!isGuide && i > 1 && i < c.points.length - 1 && plan.bodies.some((k) => enters(k, p, q, radius - 1))) {
            blame(c.stages[i - 1], 4);
          }
        }
      }

      const tube = { id: link.id, radius, points, shared };
      // A guide is wide and flat, so its three tubes are tried, not its center line
      if (isGuide) {
        const found = new Set<string>();
        for (const t of tubesOf(tube, link.kind)) {
          for (let i = 1; i < t.points.length; i++) {
            this.space.touching(t.points[i - 1], t.points[i], t.radius, shared, found);
          }
        }
        if (found.size) {
          blame(1, found.size * 2);
        }
      }

      return penalty >= limit ? null : { curves, lines, penalty, trouble, tube };
    };
    let best = attempt(Number.POSITIVE_INFINITY) as Attempt;
    let bestChosen = [...chosen];
    let tries = 1;
    for (let round = 0; best.penalty > 0 && tries < most; round++) {
      // From where it is now; after that from other starts, the same ones every time
      let here = best;
      if (round > 0) {
        for (let i = 1; i < sizes.length; i++) {
          chosen[i] = sizes[i] ? ((bestChosen[i] ?? 0) + (round * 7 + i * 3) * i) % sizes[i] : 0;
        }
        here = attempt(Number.POSITIVE_INFINITY) as Attempt;
        tries++;
      }
      const stale = new Set<number>();
      while (here.penalty > 0 && tries < most) {
        // Every option of the choice that is most in the way, then the next one, until none of them helps
        let worst = -1;
        for (let i = 1; i < sizes.length; i++) {
          if (!stale.has(i) && (sizes[i] ?? 0) > 1 && (worst < 0 || (here.trouble[i] ?? 0) > (here.trouble[worst] ?? 0))) {
            worst = i;
          }
        }
        if (worst < 0) {
          break;
        }
        const kept = chosen[worst] ?? 0;
        let good = kept;
        const before = here.penalty;
        for (let o = 1; o < sizes[worst] && here.penalty > 0 && tries < most; o++) {
          chosen[worst] = (kept + o) % sizes[worst];
          const now = attempt(here.penalty - 1e-6);
          tries++;
          if (now) {
            [here, good] = [now, chosen[worst]];
          }
        }
        chosen[worst] = good;
        if (here.penalty < before) {
          stale.clear();
        }
        stale.add(worst);
      }
      if (here.penalty < best.penalty || round === 0) {
        [best, bestChosen] = [here, [...chosen]];
      }
    }

    return { ...best, chosen: bestChosen, extra: extra.length };
  }
}

const stub = (e: End, bend: number): P => along(e.at, e.out, e.plug.reach + bend + 1);

/** Side by side first, then on top of each other. Every cable starts looking at its own place, so its lane does not depend on the others. */
function lanesOf(way: Way, rank: number): readonly Lane[] {
  return remembered(way, `rank ${rank}`, () => ownLanes(way, rank));
}

/** The same lists are asked for in every try */
const LISTS = new WeakMap<Way, Map<string, readonly Lane[]>>();
function remembered(way: Way, key: string, make: () => readonly Lane[]): readonly Lane[] {
  const lists = LISTS.get(way) ?? new Map<string, readonly Lane[]>();
  LISTS.set(way, lists);
  const list = lists.get(key) ?? make();
  lists.set(key, list);

  return list;
}

function ownLanes(way: Way, rank: number): Lane[] {
  const all: Lane[] = [];
  const isUpright = Math.abs(way.path[0][1] - way.path[1][1]) > 200;
  for (let d = 0; d < way.high; d++) {
    for (let w = 0; w < way.wide; w++) {
      const layer = (d - (way.high - 1) / 2) * LANE;
      // In a lacing the first layer is the one at the side panel, away from the middle of the rack
      const isInward = isUpright && way.up[0][0] * (way.path[0][0] - RACK_MIDDLE(way)) > 0;
      all.push({ w: (w - (way.wide - 1) / 2) * LANE, d: isInward ? -layer : layer });
    }
  }
  const start = rank % all.length;

  return [...all.slice(start), ...all.slice(0, start)];
}
const RACK_MIDDLE = (way: Way): number => way.path[0][0] - (way.route.path[0][0] || 0) * 1000;

/** The lane that keeps the order of the cables when a bundle turns from one route into the next, so that none has to cross */
function around(a: Visit, lane: Lane, b: Visit): Lane {
  const from = lanePoint(a.way, a.to, lane);
  const off = sub(from, lanePoint(a.way, a.to, { w: 0, d: 0 }));
  const step = (v: Visit, s: number): P => {
    const way = unit(sub(lanePoint(v.way, s + 1, { w: 0, d: 0 }), lanePoint(v.way, s, { w: 0, d: 0 })));

    return v.to >= v.from ? way : [-way[0], -way[1], -way[2]];
  };
  const [da, db] = [step(a, a.to), step(b, b.from)];
  const origin = lanePoint(b.way, b.from, { w: 0, d: 0 });
  const [across, up] = [sub(lanePoint(b.way, b.from, { w: 1, d: 0 }), origin), sub(lanePoint(b.way, b.from, { w: 0, d: 1 }), origin)];
  const outer = -dot(off, db);

  return { w: dot(off, across) + outer * dot(da, across), d: dot(off, up) + outer * dot(da, up) };
}

function lanesNear({ way }: Visit, near: Lane): readonly Lane[] {
  const want = { w: Math.round(near.w), d: Math.round(near.d) };
  const far = (l: Lane): number => Math.hypot(l.w - want.w, l.d - want.d);

  return remembered(way, `near ${want.w} ${want.d}`, () => ownLanes(way, 0).sort((a, b) => far(a) - far(b) || a.w - b.w || a.d - b.d));
}

function holesOf(way: Way, toward: P): readonly Lane[] {
  const p = sub(toward, way.path[0]);
  const half = (way.wide * LANE) / 2 - LANE / 2;
  const want = Math.round(Math.max(-half, Math.min(half, dot(p, way.across[0]))) * 10) / 10;

  return remembered(way, `hole ${want}`, () => holesAround(way, want, half));
}

function holesAround(way: Way, want: number, half: number): Lane[] {
  const all: Lane[] = [];
  for (const side of [0, 1, -1, 2, -2, 3, -3]) {
    const w = want + side * LANE;
    if (Math.abs(w) > half + 0.01) {
      continue;
    }
    for (let d = 0; d < way.high; d++) {
      all.push({ w, d: (Math.ceil(d / 2) * (d % 2 ? 1 : -1) + (way.high % 2 ? 0 : -0.5)) * LANE });
    }
  }

  return all;
}

const SLANT = 150;
/** Between the two contacts of a power connector */
const LEADS = 22;

/** Where a cable leaves one lane and joins the next: as close together as the two lanes come */
function change(a: Visit, la: Lane, b: Visit, lb: Lane, isStraight: boolean): [number, number] {
  let [sa, sb] = [a.to, b.from];
  const [da, db] = [unit(sub(lanePoint(a.way, sa + 1, la), lanePoint(a.way, sa, la))), unit(sub(lanePoint(b.way, sb + 1, lb), lanePoint(b.way, sb, lb)))];
  // Out of a hole a cable goes straight on until it is level with the lacing
  const [pastA, pastB] = [a, b].map((v, i) => (isStraight && v.way.route.type === 'pass' && [b, a][i].way.route.type === 'lacing' ? 700 : 60));
  if (Math.abs(dot(da, db)) > 0.9) {
    // Side by side: over to the hole on a slant
    const early = (v: Visit, s: number, other: number): number => (v.way.route.type === 'lacing' ? Math.max(0, Math.min(v.way.length, s + Math.sign(other - s) * SLANT)) : s);

    return [early(a, sa, a.from), early(b, sb, b.to)];
  }
  for (let i = 0; i < 4; i++) {
    const p = lanePoint(a.way, sa, la);
    sb = Math.max(-pastB, Math.min(b.way.length + pastB, sb + dot(sub(p, lanePoint(b.way, sb, lb)), db)));
    const q = lanePoint(b.way, sb, lb);
    sa = Math.max(-pastA, Math.min(a.way.length + pastA, sa + dot(sub(q, lanePoint(a.way, sa, la)), da)));
  }

  return [sa, sb];
}

/**
 * From a connector to its lane: straight out until it is level with the lane, then across to it. That keeps clear of
 * the lanes beside it. Moves the last corner there, or gives the corners to add.
 */
function toLane(corners: Corner[], e: End, lane: P, bodies: readonly Body[], radius: number, isStraight: boolean): P[] {
  const stubbed = corners[corners.length - 1];
  const ahead = dot(sub(lane, stubbed.at), e.out);
  const level = along(stubbed.at, e.out, ahead);
  if (
    isStraight &&
    ahead > 0 &&
    ahead < STRAIGHT_OUT &&
    dist(level, lane) > 60 &&
    [[e.at, level] as const, [level, lane] as const].every(([a, b], i) => !bodies.some((k) => enters(k, i ? a : along(a, e.out, 8), b, radius - 1)))
  ) {
    corners[corners.length - 1] = { ...stubbed, at: level };

    return [];
  }

  return clearWay(stubbed.at, lane, e, bodies, radius) ?? [];
}
const STRAIGHT_OUT = 420;

/** The straight way, or around the sides or the top of what is in between; null when that is not free either */
function clearWay(from: P, to: P, e: End, bodies: readonly Body[], radius: number): P[] | null {
  const free = (a: P, b: P): boolean => !bodies.some((k) => enters(k, a, b, radius - 1));
  if (free(from, to)) {
    return [];
  }
  if (e.rack) {
    // Sideways behind the unit and then forward beside it, or back out from between two units first
    const corners: P[] = [
      [to[0], from[1], from[2]],
      [from[0], from[1], to[2]],
    ];
    const clear = corners.find((c) => Math.abs(to[2] - from[2]) > 1 && free(from, c) && free(c, to));

    return clear ? [clear] : null;
  }
  const inWay = bodies.filter((k) => enters(k, from, to, radius - 1));
  let best: P[] | null = null;
  let least = Number.POSITIVE_INFINITY;
  for (const k of inWay) {
    for (const x of [k.low[0] - radius - 14, k.high[0] + radius + 14]) {
      const beside: P[] = [
        [x, to[1], from[2]],
        [x, to[1], to[2] + Math.sign(from[2] - to[2]) * 45],
      ];
      const way = [from, ...beside, to];
      if (!way.every((p, i) => i === 0 || free(way[i - 1], p))) {
        continue;
      }
      const length = way.reduce((s, p, i) => (i ? s + dist(p, way[i - 1]) : 0), 0);
      if (length < least) {
        [best, least] = [beside, length];
      }
    }
  }

  return best;
}

/** A cable goes through a hand-placed point on a straight piece, so it really touches it */
function viaCorners(from: P, via: readonly Vec3[] | undefined, to: P, bend: number): P[] {
  const all = (via ?? []).map(mm);

  return all.flatMap((v, i) => {
    const d = unit(sub(all[i + 1] ?? to, all[i - 1] ?? from));

    return [along(v, d, -bend), along(v, d, bend)];
  });
}

/** Corners that are too close together for two bends become one. The ends and the stubs stay. */
function loosen(corners: readonly Corner[], bend: number): Corner[] {
  const kept = [...corners];
  for (let i = 2; i < kept.length - 3; ) {
    const [a, b] = [kept[i], kept[i + 1]];
    if (a.stage && b.stage && dist(a.at, b.at) < bend * 0.75) {
      kept.splice(i, 2, { at: middleOf(a.at, b.at), stage: b.stage });
    } else {
      i++;
    }
  }

  return kept;
}

/** A short cable between two connectors, bowed out as far as its bends need */
function direct(a: End, b: End, bend: number, via?: readonly Vec3[]): Draft {
  return (pick) => {
    const t = pick(1, BOWS);
    const raised = (p: P): P => (Math.abs(a.out[1]) > 0.5 ? p : [p[0], p[1] + t.up, p[2]]);
    const [pa, pb] = [raised(stub(a, bend + t.back)), raised(stub(b, bend + t.back))];
    const facing = dot(a.out, b.out) > 0.9;
    // Side by side: both come out equally far, whatever the depth of the two parts
    const deeper = facing ? Math.max(0, dot(sub(pb, pa), a.out)) : 0;
    const pa2 = along(pa, a.out, deeper);
    const pb2 = facing ? along(pb, b.out, Math.max(0, dot(sub(pa, pb), a.out))) : pb;
    const d = unit(sub(pb2, pa2));
    const wide = facing ? Math.max(0, 2 * bend + 2 - dist(pa2, pb2)) / 2 + t.wide : 0;
    const spread = (p: P, by: number): P => along(p, d, by);
    const corners = [
      a.at,
      ...(wide ? [along(pa2, a.out, -bend * 0.9)] : []),
      spread(pa2, -wide),
      ...viaCorners(pa2, via, pb2, bend),
      spread(pb2, wide),
      ...(wide ? [along(pb2, b.out, -bend * 0.9)] : []),
      b.at,
    ];

    return [{ corners: corners.map((at) => ({ at, stage: 1 })), ends: [a, b] }];
  };
}
const BOWS = [0, 8, 16, 24, 34, 44, 60, 80]
  .flatMap((back) => [0, 8, 20].flatMap((wide) => [0, 9, -9].map((up) => ({ back, wide, up }))))
  .sort((a, b) => a.back + a.wide + Math.abs(a.up) - (b.back + b.wide + Math.abs(b.up)));

/** Waveguide: level or upright pieces between two flanges, or straight on to the wall */
function rigid(a: End | null, b: End | null, wall: P): Corner[] {
  const c = (at: P): Corner => ({ at, stage: 0 });
  const only = a ?? b;
  if (!a || !b) {
    return only ? [c(only.at), c(wall)] : [];
  }
  // The plane of the run is the one that the switch and the coupler are in; an amplifier faces it
  const p = [a, b].find((e) => Math.abs(e.out[2]) > 0.9);
  const q = p === a ? b : a;
  const upright = (e: End): boolean => Math.abs(e.out[1]) > 0.9;
  if (p) {
    const z = q.at[2];
    const lead = along(q.at, q.out, RIGID_LEAD);
    if (!upright(q)) {
      return [c(p.at), c([p.at[0], p.at[1], z]), c([p.at[0], lead[1], z]), c(q.at)];
    }
    const isAhead = (p.at[1] - q.at[1]) * q.out[1] >= RIGID_LEAD / 2;
    if (isAhead) {
      return [c(p.at), c([p.at[0], p.at[1], z]), c([q.at[0], p.at[1], z]), c(q.at)];
    }
    const x = p.at[0] - RIGID_LEAD * 1.3;

    return [c(p.at), c([p.at[0], p.at[1], z]), c([x, p.at[1], z]), c([x, lead[1], z]), c([q.at[0], lead[1], z]), c(q.at)];
  }
  if (upright(a) !== upright(b)) {
    const [v, h] = upright(a) ? [a, b] : [b, a];

    return [c(v.at), c([v.at[0], h.at[1], v.at[2]]), c(h.at)];
  }
  const x = a.at[0] + a.out[0] * 62;

  return [c(a.at), c([x, a.at[1], a.at[2]]), c([x, b.at[1], b.at[2]]), c(b.at)];
}
const RIGID_LEAD = 95;

/** A duct for a waveguide belongs to the flange this close to its start, mm */
const GUIDE_START = 60;

/** How far a guide can go round another one: out of each connector by this much, then this far to the front or back */
type Detour = readonly [lead: number, z: number];
const DETOURS: readonly Detour[] = [[0, 0], ...[95, 170, 260].flatMap((lead) => [-70, 70, -140, 140, -220, 220].map((z): Detour => [lead, z]))];

function aside(corners: Corner[], a: End | null, b: End | null, [lead, z]: Detour): Corner[] {
  if (!a || !b || !z) {
    return corners;
  }
  const c = (at: P): Corner => ({ at, stage: 1 });
  const back = ([x, y, was]: P): P => [x, y, was + z];
  const [from, to] = [along(a.at, a.out, lead), along(b.at, b.out, lead)];

  return [corners[0], c(from), c(back(from)), ...corners.slice(1, -1).map((k) => c(back(k.at))), c(back(to)), c(to), corners[corners.length - 1]];
}
