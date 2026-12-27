import { gapSquared, type P } from './path';

/** A solid box in the room, mm */
export interface Body {
  readonly key: string;
  readonly low: P;
  readonly high: P;
  /** One of the many small boxes that a model is made of. Only the finished way of a cable is checked against these. */
  readonly isFine?: boolean;
}

/** An opening for cables in a part: a hole in the roof of a rack, or a brush panel */
export interface Opening {
  readonly key: string;
  readonly low: P;
  readonly high: P;
}

export interface Tube {
  readonly id: string;
  readonly radius: number;
  readonly points: readonly P[];
  /** Numbers of the points where a new piece starts, after a stretch that is hidden in a duct */
  readonly gaps?: ReadonlySet<number>;
  /** Places where it may touch others: connectors that two cables share */
  readonly shared: readonly P[];
}

const CELL = 80;
const SHARED = 75;
const key = (x: number, y: number, z: number): number => (x + 512) * 1048576 + (y + 512) * 1024 + z + 512;

/** Cables that are in place, found by where they are */
export class Space {
  private readonly cells_ = new Map<number, number[]>();
  private readonly from_: P[] = [];
  private readonly to_: P[] = [];
  private readonly tube_: Tube[] = [];
  /** Smallest box around each piece, radius included: six numbers each */
  private readonly box_: number[] = [];
  private readonly seen_: number[] = [];
  /** Number of the first piece of each cable */
  private readonly first_ = new Map<Tube, number>();
  private stamp_ = 0;

  add(tube: Tube): void {
    this.first_.set(tube, this.from_.length);
    for (let i = 1; i < tube.points.length; i++) {
      const n = this.from_.length;
      this.from_.push(tube.points[i - 1]);
      this.to_.push(tube.points[i]);
      this.tube_.push(tube);
      this.seen_.push(0);
      if (tube.gaps?.has(i)) {
        this.box_.push(0, 0, 0, 0, 0, 0);
        continue;
      }
      const [a, b, r] = [tube.points[i - 1], tube.points[i], tube.radius];
      for (const k of [0, 1, 2] as const) {
        this.box_.push(Math.min(a[k], b[k]) - r, Math.max(a[k], b[k]) + r);
      }
      cellsOf(tube.points[i - 1], tube.points[i], tube.radius, (k) => {
        const list = this.cells_.get(k);
        if (list) {
          list.push(n);
        } else {
          this.cells_.set(k, [n]);
        }
      });
    }
  }

  remove(tube: Tube): void {
    const first = this.first_.get(tube);
    if (first === undefined) {
      return;
    }
    this.first_.delete(tube);
    for (let i = 1; i < tube.points.length; i++) {
      const n = first + i - 1;
      if (tube.gaps?.has(i)) {
        continue;
      }
      cellsOf(tube.points[i - 1], tube.points[i], tube.radius, (k) => {
        const list = this.cells_.get(k);
        const at = list?.indexOf(n) ?? -1;
        if (at >= 0) {
          list?.splice(at, 1);
        }
      });
    }
  }

  /** Cables that a piece from p to q would run into */
  touching(p: P, q: P, radius: number, shared: readonly P[], found: Set<string>): number {
    const before = found.size;
    const stamp = ++this.stamp_;
    const box = this.box_;
    const [x0, x1] = p[0] < q[0] ? [p[0] - radius, q[0] + radius] : [q[0] - radius, p[0] + radius];
    const [y0, y1] = p[1] < q[1] ? [p[1] - radius, q[1] + radius] : [q[1] - radius, p[1] + radius];
    const [z0, z1] = p[2] < q[2] ? [p[2] - radius, q[2] + radius] : [q[2] - radius, p[2] + radius];
    cellsOf(p, q, radius, (k) => {
      const list = this.cells_.get(k);
      if (!list) {
        return;
      }
      for (const n of list) {
        const b = n * 6;
        if (box[b] >= x1 || box[b + 1] <= x0 || box[b + 2] >= y1 || box[b + 3] <= y0 || box[b + 4] >= z1 || box[b + 5] <= z0) {
          continue;
        }
        if (this.seen_[n] === stamp) {
          continue;
        }
        this.seen_[n] = stamp;
        const t = this.tube_[n];
        const near = radius + t.radius;
        if (found.has(t.id) || gapSquared(p, q, this.from_[n], this.to_[n]) >= near * near) {
          continue;
        }
        // Only the first bit counts as shared, not all of a long straight piece that starts there
        const own = shared.filter((s) => t.shared.some((o) => near2(s, o, 30)));
        if (own.length) {
          const rest = beyond(p, q, own, SHARED);
          if (!rest || gapSquared(rest[0], rest[1], this.from_[n], this.to_[n]) >= near * near) {
            continue;
          }
        }
        found.add(t.id);
      }
    });

    return found.size - before;
  }
}

/** So far from its end a cable may touch what it is plugged into, mm */
const OWN_END = 60;

/** Everything solid in the room, found by where it is */
export class SolidSpace {
  private readonly cells_ = new Map<number, Body[]>();
  private in_: ReadonlySet<Body> = new Set();

  /** Makes these the bodies in the room. Those that are the same objects as before stay where they are. */
  update(bodies: readonly Body[]): void {
    const shaped = new Set(bodies.filter((b) => b.isFine).map((b) => b.key));
    // The plain box is only for finding a way where the real shape is known
    const now = new Set(bodies.filter((b) => !b.key.endsWith(' front') && (b.isFine || !shaped.has(b.key))));
    for (const b of this.in_) {
      if (!now.has(b)) {
        SolidSpace.eachCell_(b, (k) => {
          const list = this.cells_.get(k);
          list?.splice(list.indexOf(b), 1);
        });
      }
    }
    for (const b of now) {
      if (!this.in_.has(b)) {
        SolidSpace.eachCell_(b, (k) => {
          const list = this.cells_.get(k);
          if (list) {
            list.push(b);
          } else {
            this.cells_.set(k, [b]);
          }
        });
      }
    }
    this.in_ = now;
  }

  private static eachCell_(b: Body, use: (k: number) => void): void {
    for (let x = Math.floor(b.low[0] / CELL); x <= Math.floor(b.high[0] / CELL); x++) {
      for (let y = Math.floor(b.low[1] / CELL); y <= Math.floor(b.high[1] / CELL); y++) {
        for (let z = Math.floor(b.low[2] / CELL); z <= Math.floor(b.high[2] / CELL); z++) {
          use(key(x, y, z));
        }
      }
    }
  }

  /** What a piece of cable goes into, apart from openings and from the part that its own end is plugged into */
  into(p: P, q: P, radius: number, ends: readonly P[], openings: readonly Opening[], use: (body: Body, at: P) => void): void {
    cellsOf(p, q, radius, (k) => {
      for (const b of this.cells_.get(k) ?? []) {
        const inside = partIn(b, p, q, radius);
        if (!inside) {
          continue;
        }
        const [s, t] = inside.map((f): P => [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, p[2] + (q[2] - p[2]) * f]);
        if (b.isFine && ends.some((e) => near2(e, s, OWN_END) && near2(e, t, OWN_END))) {
          continue;
        }
        if (!b.isFine && openings.some((o) => o.key === b.key && [0, 1, 2].every((i) => Math.min(s[i], t[i]) >= o.low[i] && Math.max(s[i], t[i]) <= o.high[i]))) {
          continue;
        }
        if (!b.isFine && ends.some((e) => holds(b, e))) {
          continue;
        }
        use(b, [(s[0] + t[0]) / 2, (s[1] + t[1]) / 2, (s[2] + t[2]) / 2]);
      }
    });
  }
}

/** A straight piece without what is closer to one of these points than so many mm. Null when nothing is left. */
export function beyond(p: P, q: P, ends: readonly P[], reach: number): [P, P] | null {
  let [from, to] = [0, 1];
  const d: P = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
  const a = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
  if (a === 0) {
    return ends.some((e) => near2(e, p, reach)) ? null : [p, q];
  }
  for (const e of ends) {
    const f: P = [p[0] - e[0], p[1] - e[1], p[2] - e[2]];
    const b = f[0] * d[0] + f[1] * d[1] + f[2] * d[2];
    const root = b * b - a * (f[0] ** 2 + f[1] ** 2 + f[2] ** 2 - reach * reach);
    if (root <= 0) {
      continue;
    }
    const [t0, t1] = [(-b - Math.sqrt(root)) / a, (-b + Math.sqrt(root)) / a];
    if (t0 <= 0) {
      from = Math.max(from, t1);
    } else if (t1 >= 1) {
      to = Math.min(to, t0);
    }
  }
  const at = (t: number): P => [p[0] + d[0] * t, p[1] + d[1] * t, p[2] + d[2] * t];

  return from < to ? [at(from), at(to)] : null;
}

const near2 = (a: P, b: P, d: number): boolean => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2 < d * d;

/** Cells along a straight piece. Long slanted ones are cut, so that they do not fill a whole block. */
function cellsOf(p: P, q: P, r: number, use: (key: number) => void): void {
  const [dx, dy, dz] = [Math.abs(q[0] - p[0]), Math.abs(q[1] - p[1]), Math.abs(q[2] - p[2])];
  const longest = Math.max(dx, dy, dz);
  const slanted = dx + dy + dz - longest > CELL / 2;
  const parts = slanted ? Math.ceil(longest / CELL) : 1;
  for (let i = 0; i < parts; i++) {
    const [t0, t1] = [i / parts, (i + 1) / parts];
    const x0 = Math.floor((p[0] + Math.min((q[0] - p[0]) * t0, (q[0] - p[0]) * t1) - r) / CELL);
    const x1 = Math.floor((p[0] + Math.max((q[0] - p[0]) * t0, (q[0] - p[0]) * t1) + r) / CELL);
    const y0 = Math.floor((p[1] + Math.min((q[1] - p[1]) * t0, (q[1] - p[1]) * t1) - r) / CELL);
    const y1 = Math.floor((p[1] + Math.max((q[1] - p[1]) * t0, (q[1] - p[1]) * t1) + r) / CELL);
    const z0 = Math.floor((p[2] + Math.min((q[2] - p[2]) * t0, (q[2] - p[2]) * t1) - r) / CELL);
    const z1 = Math.floor((p[2] + Math.max((q[2] - p[2]) * t0, (q[2] - p[2]) * t1) + r) / CELL);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) {
          use(key(x, y, z));
        }
      }
    }
  }
}

/** True for a jack in the edge of a worktop, which happens when its unit was pushed there. No cable to it keeps clear of that top. */
export const holds = ({ key: name, low, high }: Body, at: P): boolean => name.startsWith('worktop') && [0, 1, 2].every((i) => at[i] > low[i] && at[i] < high[i]);

/** True when the straight piece goes into the box */
export const enters = (body: Body, p: P, q: P, r: number): boolean => partIn(body, p, q, r) !== null;

/** Which part of the straight piece is in the box, as fractions of its length */
function partIn({ low, high }: Body, p: P, q: P, r: number): [number, number] | null {
  if ((p[0] <= low[0] - r && q[0] <= low[0] - r) || (p[0] >= high[0] + r && q[0] >= high[0] + r)) {
    return null;
  }
  if ((p[1] <= low[1] - r && q[1] <= low[1] - r) || (p[1] >= high[1] + r && q[1] >= high[1] + r)) {
    return null;
  }
  if ((p[2] <= low[2] - r && q[2] <= low[2] - r) || (p[2] >= high[2] + r && q[2] >= high[2] + r)) {
    return null;
  }
  let near = 0;
  let far = 1;
  for (let k = 0; k < 3; k++) {
    const d = q[k] - p[k];
    const [least, most] = [low[k] - r, high[k] + r];
    if (Math.abs(d) < 1e-9) {
      if (p[k] <= least || p[k] >= most) {
        return null;
      }
      continue;
    }
    const [a, b] = [(least - p[k]) / d, (most - p[k]) / d];
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
    if (near >= far) {
      return null;
    }
  }

  return [near, far];
}
