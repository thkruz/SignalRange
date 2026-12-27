/**
 * The shape of the free parts of the cables: gravity pulls them down, their stiffness makes wide bends, and they stay out of
 * solid things and of each other. All cables are worked out together, from where the router laid them, so that none of them
 * ends up on the other side of its neighbor. The same input always gives the same shapes.
 */
import { dist, dot, type P, sub, unit } from './path';
import type { Body } from './space';
import { finish, type Steps } from './steps';

/** A point hangs free, lies on something that holds it, or sits in its plug and does not move at all */
export type Grip = 'free' | 'lies' | 'fixed';

/** One cable, or one visible piece of it, as points at even distances, mm */
export interface Strand {
  readonly points: readonly P[];
  readonly grip: readonly Grip[];
  readonly radius: number;
  /** Smallest radius of a bend, mm */
  readonly bend: number;
  /** From 0, limp, to 1, stiff */
  readonly stiff: number;
  /** Length over what the curve needs, as a part of it */
  readonly slack: number;
}

const ROUNDS = 60;
/** The last rounds only see to the bends and to what is solid */
const LAST = 10;
/** Most turns to open the bends of one part */
const TURNS = 300;
/** In the first of these turns the points only spread along their line; after that a bend that is still tight gets more length */
const EVEN = 25;
/** Rounds between two looks at what is near */
const LOOK = 10;
/** Away from what holds it, by so many points, a cable makes wide bends with this radius if it has the room, mm */
const AWAY = 5;
/** How many points at each side of a bend that is still too tight move to open it */
const AROUND = 20;
const WIDE = 160;
/** Solid things thinner than this can be between two points of a cable, mm */
const PLATE = 16;
const CELL = 24;
const SOLID_CELL = 60;
/** How far around a point solid things count, mm */
const REACH = 26;
const GRAVITY = 0.36;
const FASTEST = 3.5;
/** Room left to solid things, for the parts between two points, mm */
const CLEAR = 1.5;
/** So close to its plug the shape of the thing it is plugged into does not count: the plug sits in it, mm */
const OWN_END = 60;
/** The same along the cable, in points: one that comes back past its own plug stays out of that thing */
const OWN_POINTS = 10;

/** Length of a smooth curve between two places that leaves and arrives in the given directions */
function curveLength(a: P, da: P, b: P, db: P, bend: number): number {
  const chord = dist(a, b);
  const turn = Math.acos(Math.max(-1, Math.min(1, dot(da, db))));
  const reach = Math.max(chord * (1 + turn / Math.PI), bend * turn);
  let length = 0;
  let last = a;
  for (let i = 1; i <= 16; i++) {
    const t = i / 16;
    const [h1, h2, h3, h4] = [2 * t ** 3 - 3 * t * t + 1, t ** 3 - 2 * t * t + t, -2 * t ** 3 + 3 * t * t, t ** 3 - t * t];
    const p = [0, 1, 2].map((k) => h1 * a[k] + h2 * reach * da[k] + h3 * b[k] + h4 * reach * db[k]) as unknown as P;
    length += dist(p, last);
    last = p;
  }

  // Where it has to come round to its other end, the bends take their own length
  const straight = unit(sub(b, a));
  const angle = (d: P): number => Math.acos(Math.max(-1, Math.min(1, dot(d, straight))));

  return Math.max(length, chord + bend * 1.1 * (angle(da) + angle(db)));
}

const cellKey = (x: number, y: number, z: number): number => (x + 512) * 1048576 + (y + 512) * 1024 + z + 512;

/** Solid boxes by where they are, each a little larger than it is */
class Solids {
  private readonly cells_ = new Map<number, number[]>();
  readonly box: Float64Array;

  constructor(bodies: readonly Body[]) {
    this.box = new Float64Array(bodies.length * 6);
    for (const [n, { low, high }] of bodies.entries()) {
      this.box.set([...low, ...high], n * 6);
      const [a, b] = [low.map((v) => Math.floor((v - REACH) / SOLID_CELL)), high.map((v) => Math.floor((v + REACH) / SOLID_CELL))];
      for (let x = a[0]; x <= b[0]; x++) {
        for (let y = a[1]; y <= b[1]; y++) {
          for (let z = a[2]; z <= b[2]; z++) {
            const key = cellKey(x, y, z);
            const list = this.cells_.get(key);
            if (list) {
              list.push(n);
            } else {
              this.cells_.set(key, [n]);
            }
          }
        }
      }
    }
  }

  near(x: number, y: number, z: number): readonly number[] | undefined {
    return this.cells_.get(cellKey(Math.floor(x / SOLID_CELL), Math.floor(y / SOLID_CELL), Math.floor(z / SOLID_CELL)));
  }

  /** How deep a point with this radius is in a box; negative outside */
  depth(n: number, x: number, y: number, z: number, r: number): number {
    const { box } = this;
    const b = n * 6;

    return Math.min(x - box[b] + r, box[b + 3] + r - x, y - box[b + 1] + r, box[b + 4] + r - y, z - box[b + 2] + r, box[b + 5] + r - z);
  }
}

interface Span {
  readonly strand: number;
  /** The held points at both ends */
  readonly from: number;
  readonly to: number;
  rest: number;
  readonly want: number;
  /** The longest reach, in points, over which its stiffness works */
  readonly widest: number;
}

/** Moves the free points of all strands to where they hang. Gives the points of each strand. */
export const hangFree = (strands: readonly Strand[], bodies: readonly Body[]): P[][] => finish(hangingFree(strands, bodies));

/** The same in small steps */
export function* hangingFree(strands: readonly Strand[], bodies: readonly Body[]): Steps<P[][]> {
  const total = strands.reduce((n, s) => n + s.points.length, 0);
  const [at, start] = [new Float64Array(total * 3), new Float64Array(total * 3)];
  const free = new Uint8Array(total);
  const owner = new Int32Array(total);
  const thickness = new Float64Array(total);
  const first: number[] = [];
  const spans: Span[] = [];
  let n = 0;
  for (const [k, s] of strands.entries()) {
    first.push(n);
    for (const [i, p] of s.points.entries()) {
      at.set(p, (n + i) * 3);
      owner[n + i] = k;
      thickness[n + i] = s.radius;
      free[n + i] = s.grip[i] === 'free' ? 1 : 0;
    }
    for (let i = 1; i < s.points.length; i++) {
      if (s.grip[i] !== 'free' || s.grip[i - 1] === 'free') {
        continue;
      }
      let to = i;
      while (to < s.points.length - 1 && s.grip[to] === 'free') {
        to++;
      }
      const from = i - 1;
      const { points: q } = s;
      let length = 0;
      for (let j = from + 1; j <= to; j++) {
        length += dist(q[j], q[j - 1]);
      }
      const [da, db] = [unit(sub(q[from], q[Math.max(0, from - 1)])), unit(sub(q[Math.min(q.length - 1, to + 1)], q[to]))];
      const smooth = s.grip[to] !== 'free' ? curveLength(q[from], da, q[to], db, s.bend) : length;
      spans.push({
        strand: k,
        from: n + from,
        to: n + to,
        rest: length / (to - from),
        want: (Math.min(Math.max(length + s.bend * 1.5, length * 1.03), smooth) * (1 + s.slack * Math.min(1, 400 / length))) / (to - from),
        widest: to - from > 60 ? 32 : to - from > 30 ? 16 : 8,
      });
      i = to;
    }
    n += s.points.length;
  }
  start.set(at);

  const solids = new Solids(bodies);
  const [mover, solidAt, solidList, nextTo, neighbors] = [[] as number[], new Int32Array(total + 1), [] as number[], new Int32Array(total + 1), [] as number[]];
  const place = new Int32Array(total).fill(-1);
  for (let i = 0; i < total; i++) {
    if (free[i]) {
      place[i] = mover.push(i) - 1;
    }
  }
  const ownAt = strands.map(({ points }, k) =>
    [0, points.length - 1].map((nth) => {
      const end = points[nth];
      const keys = new Set((solids.near(...end) ?? []).filter((b) => solids.depth(b, ...end, 3) > 0).map((b) => bodies[b].key));

      return { point: first[k] + nth, end, keys };
    })
  );
  const isOwn = (b: number, i: number, x: number, y: number, z: number): boolean =>
    ownAt[owner[i]].some(
      ({ point, end, keys }) => keys.has(bodies[b].key) && Math.abs(i - point) <= OWN_POINTS && (x - end[0]) ** 2 + (y - end[1]) ** 2 + (z - end[2]) ** 2 < OWN_END ** 2
    );
  const look = (): void => {
    [solidList.length, neighbors.length] = [0, 0];
    for (const [m, i] of mover.entries()) {
      solidAt[m] = solidList.length;
      const [x, y, z] = [at[i * 3], at[i * 3 + 1], at[i * 3 + 2]];
      const near = solids.near(x, y, z);
      if (!near) {
        continue;
      }
      const radius = thickness[i];
      for (const b of near) {
        // What the router let the cable go through, such as the foam of a floor or a bracket, does not stop it here
        if (solids.depth(b, x, y, z, radius + REACH) > 0 && solids.depth(b, start[i * 3], start[i * 3 + 1], start[i * 3 + 2], radius * 0.3) <= 0 && !isOwn(b, i, x, y, z)) {
          solidList.push(b);
        }
      }
    }
    solidAt[mover.length] = solidList.length;
    // Points by cell, in one list
    const SIZE = 1 << 16;
    const cell = (x: number, y: number, z: number): number => ((Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) >>> 0) & (SIZE - 1);
    const count = new Int32Array(SIZE + 1);
    const cellOf = new Int32Array(total);
    for (let i = 0; i < total; i++) {
      cellOf[i] = cell(Math.floor(at[i * 3] / CELL), Math.floor(at[i * 3 + 1] / CELL), Math.floor(at[i * 3 + 2] / CELL));
      count[cellOf[i] + 1]++;
    }
    for (let c = 0; c < SIZE; c++) {
      count[c + 1] += count[c];
    }
    const fill = count.slice();
    const list = new Int32Array(total);
    for (let i = 0; i < total; i++) {
      list[fill[cellOf[i]]++] = i;
    }
    for (const [m, i] of mover.entries()) {
      nextTo[m] = neighbors.length;
      const [x, y, z] = [at[i * 3], at[i * 3 + 1], at[i * 3 + 2]];
      const [cx, cy, cz] = [Math.floor(x / CELL), Math.floor(y / CELL), Math.floor(z / CELL)];
      const most = (thickness[i] + 16) ** 2;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dz = -1; dz <= 1; dz++) {
            const c = cell(cx + dx, cy + dy, cz + dz);
            for (let q = count[c]; q < count[c + 1]; q++) {
              const j = list[q];
              // Each pair once, and not the next points of the same cable
              if ((free[j] && j <= i) || (owner[j] === owner[i] && Math.abs(i - j) < 9)) {
                continue;
              }
              if ((at[j * 3] - x) ** 2 + (at[j * 3 + 1] - y) ** 2 + (at[j * 3 + 2] - z) ** 2 < most) {
                neighbors.push(j);
              }
            }
          }
        }
      }
    }
    nextTo[mover.length] = neighbors.length;
  };

  const straighten = (i: number, k: number, by: number): void => {
    const a = (i - k) * 3;
    const b = i * 3;
    const c = (i + k) * 3;
    const wa = free[i - k];
    const wb = free[i];
    const wc = free[i + k];
    const sum = wa * 0.25 + wb + wc * 0.25;
    if (sum === 0) {
      return;
    }
    const f = by / sum;
    const x = ((at[a] + at[c]) / 2 - at[b]) * f;
    const y = ((at[a + 1] + at[c + 1]) / 2 - at[b + 1]) * f;
    const z = ((at[a + 2] + at[c + 2]) / 2 - at[b + 2]) * f;
    if (wa) {
      at[a] -= x * 0.5;
      at[a + 1] -= y * 0.5;
      at[a + 2] -= z * 0.5;
    }
    if (wb) {
      at[b] += x;
      at[b + 1] += y;
      at[b + 2] += z;
    }
    if (wc) {
      at[c] -= x * 0.5;
      at[c + 1] -= y * 0.5;
      at[c + 2] -= z * 0.5;
    }
  };
  /** How much tighter a bend is than the cable can take; up to 1 it is wide enough */
  const bent = (i: number, bend: number): number => {
    const a = (i - 1) * 3;
    const b = i * 3;
    const c = b + 3;
    const x = (at[a] + at[c]) / 2 - at[b];
    const y = (at[a + 1] + at[c + 1]) / 2 - at[b + 1];
    const z = (at[a + 2] + at[c + 2]) / 2 - at[b + 2];
    const sag = Math.sqrt(x * x + y * y + z * z);
    const half2 = ((at[c] - at[a]) ** 2 + (at[c + 1] - at[a + 1]) ** 2 + (at[c + 2] - at[a + 2]) ** 2) / 4;
    const most = half2 / (2 * bend * 1.15);

    return sag / most;
  };
  /** Opens a bend that is tighter than the cable can take */
  const open = (i: number, bend: number): number => {
    const by = bent(i, bend);
    if (by > 1) {
      straighten(i, 1, 1 - 1 / by);
    }

    return by;
  };
  const stretch = (i: number, rest: number): void => {
    const [wi, wj] = [free[i], free[i + 1]];
    if (wi + wj === 0) {
      return;
    }
    const a = i * 3;
    const b = a + 3;
    const x = at[b] - at[a];
    const y = at[b + 1] - at[a + 1];
    const z = at[b + 2] - at[a + 2];
    const d = (1 - rest / (Math.sqrt(x * x + y * y + z * z) || 1e-6)) / (wi + wj);
    if (wi) {
      at[a] += x * d;
      at[a + 1] += y * d;
      at[a + 2] += z * d;
    }
    if (wj) {
      at[b] -= x * d;
      at[b + 1] -= y * d;
      at[b + 2] -= z * d;
    }
  };
  const touch = (): void => {
    for (let m = 0; m < mover.length; m++) {
      const i = mover[m] * 3;
      const radius = thickness[mover[m]];
      for (let q = nextTo[m]; q < nextTo[m + 1]; q++) {
        const o = neighbors[q];
        const j = o * 3;
        const least = radius + thickness[o];
        let x = at[i] - at[j];
        let y = at[i + 1] - at[j + 1];
        let z = at[i + 2] - at[j + 2];
        // The nearest place on the other cable between its points
        const e = o + 1 < total && owner[o + 1] === owner[o] ? j + 3 : j - 3;
        const ux = at[e] - at[j];
        const uy = at[e + 1] - at[j + 1];
        const uz = at[e + 2] - at[j + 2];
        const t = Math.max(-0.5, Math.min(0.5, (x * ux + y * uy + z * uz) / (ux * ux + uy * uy + uz * uz || 1)));
        x -= ux * t;
        y -= uy * t;
        z -= uz * t;
        const gap2 = x * x + y * y + z * z;
        if (gap2 >= least * least) {
          continue;
        }
        const gap = Math.sqrt(gap2) || 0.01;
        const push = (((least - gap) / gap) * 0.5) / (free[o] ? 2 : 1);
        at[i] += x * push;
        at[i + 1] += y * push;
        at[i + 2] += z * push;
        if (free[o]) {
          at[j] -= x * push;
          at[j + 1] -= y * push;
          at[j + 2] -= z * push;
        }
      }
    }
  };
  const { box } = solids;
  /** Whether a cable comes from one side of a plate and goes on at the other, so that it has to go around the edge */
  const isAcross = (n: number, b: number, e: number): boolean => {
    if (box[b + 3 + e] - box[b + e] > PLATE) {
      return false;
    }
    const [a, c] = [at[Math.max(first[owner[n]], n - 3) * 3 + e], at[Math.min(first[owner[n]] + strands[owner[n]].points.length - 1, n + 3) * 3 + e]];

    return (a < box[b + e] && c > box[b + 3 + e]) || (c < box[b + e] && a > box[b + 3 + e]);
  };
  /** Which way and how far something is moved out of a box; `least` is infinite where it stays */
  const exit = { axis: 0, by: 0, least: 0 };
  /** Sees whether a place with radius `r` on the cable at point `n` is in a box */
  const isIn = (b: number, n: number, r: number, x: number, y: number, z: number): boolean => {
    const i = n * 3;
    exit.least = Number.POSITIVE_INFINITY;
    for (let e = 0; e < 3; e++) {
      const v = e === 0 ? x : e === 1 ? y : z;
      const low = v - box[b + e] + r;
      const high = box[b + 3 + e] + r - v;
      if (low <= 0 || high <= 0) {
        return false;
      }
      if (Math.min(low, high) < exit.least && !isAcross(n, b, e)) {
        // Out of a plate on the side where the router laid the cable
        const isThin = box[b + 3 + e] - box[b + e] < PLATE;
        const isLow = isThin && start[i + e] < box[b + e] ? true : isThin && start[i + e] > box[b + 3 + e] ? false : low < high;
        const out = isLow ? low : high;
        if (out < exit.least) {
          exit.least = out;
          exit.axis = e;
          exit.by = isLow ? -out : out;
        }
      }
    }

    return exit.least < Number.POSITIVE_INFINITY;
  };
  /** Moves the points of a stretch out of what is solid, and what is between two points out of thin things */
  const leave = (from: number, to: number): void => {
    for (let n = from; n <= to; n++) {
      const m = place[n];
      if (m < 0) {
        continue;
      }
      const i = n * 3;
      const r = thickness[n] + CLEAR;
      for (let q = solidAt[m]; q < solidAt[m + 1]; q++) {
        const b = solidList[q] * 6;
        if (isIn(b, n, r, at[i], at[i + 1], at[i + 2])) {
          at[i + exit.axis] += exit.by;
        }
        if (owner[n + 1] !== owner[n]) {
          continue;
        }
        const j = i + 3;
        if (isIn(b, n, r - CLEAR, (at[i] + at[j]) / 2, (at[i + 1] + at[j + 1]) / 2, (at[i + 2] + at[j + 2]) / 2)) {
          at[i + exit.axis] += exit.by;
          if (free[n + 1]) {
            at[j + exit.axis] += exit.by;
          }
        }
      }
      if (at[i + 1] < thickness[n]) {
        at[i + 1] = thickness[n];
      }
    }
  };
  const longOf = ({ from, to }: Pick<Span, 'from' | 'to'>): number => {
    let long = 0;
    for (let i = from * 3; i < to * 3; i += 3) {
      const x = at[i + 3] - at[i];
      const y = at[i + 4] - at[i + 1];
      const z = at[i + 5] - at[i + 2];
      long += Math.sqrt(x * x + y * y + z * z);
    }

    return long;
  };
  const before = new Float64Array(total * 3);
  for (let round = 0; round < ROUNDS; round++) {
    if (round % LOOK === 0) {
      look();
    }
    yield;
    before.set(at);
    const isLast = round >= ROUNDS - LAST;
    if (!isLast) {
      for (const i of mover) {
        at[i * 3 + 1] -= GRAVITY;
      }
    }
    for (const s of spans) {
      const { stiff, bend } = strands[s.strand];
      const [low, high] = [first[s.strand], first[s.strand] + strands[s.strand].points.length - 1];
      s.rest = isLast ? Math.max(s.want, longOf(s) / (s.to - s.from)) : Math.max(s.want, s.rest * 0.983);
      if (isLast) {
        for (let i = Math.max(low + 2, s.from); i < Math.min(high - 1, s.to + 1); i++) {
          straighten(i, 2, 0.1);
          straighten(i, 1, 0.2);
        }
      } else {
        // Wide and narrow bends in turn, for speed
        const [wide, narrow] = round % 2 ? [4, 1] : [round < ROUNDS * 0.6 ? s.widest : 4, 2];
        for (let k = wide; k >= narrow; k >>= 1) {
          for (let i = Math.max(low + k, s.from - k + 1); i < Math.min(high - k + 1, s.to + k); i++) {
            straighten(i, k, stiff);
          }
        }
      }
      if (round % 2) {
        for (let i = s.from; i < s.to; i++) {
          stretch(i, s.rest);
        }
      } else {
        for (let i = s.to - 1; i >= s.from; i--) {
          stretch(i, s.rest);
        }
      }
      for (let i = Math.max(low + 1, s.from); i <= Math.min(s.to, high - 1); i++) {
        open(i, i - s.from > AWAY && s.to - i > AWAY ? WIDE : bend);
      }
    }
    touch();
    leave(0, total - 1);
    for (const m of mover) {
      const i = m * 3;
      const x = at[i] - before[i];
      const y = at[i + 1] - before[i + 1];
      const z = at[i + 2] - before[i + 2];
      const far = Math.sqrt(x * x + y * y + z * z);
      if (far > FASTEST) {
        at[i] = before[i] + (x * FASTEST) / far;
        at[i + 1] = before[i + 1] + (y * FASTEST) / far;
        at[i + 2] = before[i + 2] + (z * FASTEST) / far;
      }
    }
  }

  /** Spreads the free points of a stretch evenly along the line that they make. To push them apart would fold the line. */
  const spread = (from: number, to: number): void => {
    for (let a = from; a < to; a++) {
      let b = a + 1;
      while (b < to && free[b]) {
        b++;
      }
      if (b - a > 2) {
        const line = at.slice(a * 3, b * 3 + 3);
        const step = longOf({ from: a, to: b }) / (b - a);
        let [j, gone, long] = [0, 0, 0];
        for (let i = a + 1; i < b; i++) {
          const want = (i - a) * step;
          while (j < b - a && gone + long <= want) {
            gone += long;
            long = Math.hypot(line[j * 3 + 3] - line[j * 3], line[j * 3 + 4] - line[j * 3 + 1], line[j * 3 + 5] - line[j * 3 + 2]);
            j++;
          }
          const t = Math.min(1, (want - gone) / (long || 1));
          for (let e = 0; e < 3; e++) {
            at[i * 3 + e] = line[(j - 1) * 3 + e] + (line[j * 3 + e] - line[(j - 1) * 3 + e]) * t;
          }
        }
      }
      a = b - 1;
    }
  };
  /** Opens the bends of a stretch, turn by turn. Gives the point that is still bent the most, if any is too tight. */
  const ease = (from: number, to: number, bend: number): number => {
    let tight = -1;
    for (let turn = 0; turn < TURNS; turn++) {
      let worst = 1.08;
      tight = -1;
      for (let i = from + 1; i < to; i++) {
        const by = open(i, bend);
        if (by > worst) {
          [worst, tight] = [by, i];
        }
      }
      if (tight < 0) {
        break;
      }
      if (turn < EVEN && turn % 8 === 0) {
        spread(from, to);
      } else if (turn % 8 === 7 && turn > EVEN) {
        const rest = longOf({ from, to }) / (to - from);
        for (let i = from; i < to; i++) {
          stretch(i, rest);
        }
      }
      if (turn % 4 === 3) {
        leave(from, to);
      }
    }

    return tight;
  };
  for (const s of spans) {
    const { grip, bend } = strands[s.strand];
    yield;
    const [low, high] = [first[s.strand], first[s.strand] + grip.length - 1];
    let [from, to] = [Math.max(low, s.from - 1), Math.min(high, s.to + 1)];
    // Where a bend stays too tight, the cable comes away from what holds it a little earlier
    for (let tries = 0; tries < 6; tries++) {
      const tight = ease(from, to, bend);
      if (tight < 0) {
        break;
      }
      for (let i = Math.max(low, tight - 7); i <= Math.min(high, tight + 7); i++) {
        if (grip[i - low] === 'lies') {
          free[i] = 1;
          [from, to] = [Math.max(low, Math.min(from, i - 2)), Math.min(high, Math.max(to, i + 2))];
        }
      }
    }
    leave(from, to);
  }
  // Where one part opened its end, the next one may have become too tight
  for (const [k, { points, bend }] of strands.entries()) {
    yield;
    const [low, high] = [first[k], first[k] + points.length - 1];
    for (let tries = 0; tries < 4; tries++) {
      let [tight, worst] = [-1, 1.08];
      for (let i = low + 1; i < high; i++) {
        const by = bent(i, bend);
        if (by > worst) {
          [worst, tight] = [by, i];
        }
      }
      if (tight < 0) {
        break;
      }
      ease(Math.max(low, tight - AROUND), Math.min(high, tight + AROUND), bend);
    }
  }

  return strands.map((s, k) => s.points.map((_, i): P => [at[(first[k] + i) * 3], at[(first[k] + i) * 3 + 1], at[(first[k] + i) * 3 + 2]]));
}
