/**
 * @file quick-form - A simple form of a cable for the time until its full one is there
 */
import type { Vec3 } from '../layout/site-layout';

/** An end of a cable: where it is plugged in, and the way out of the connector */
export interface Tip {
  readonly at: Vec3;
  readonly out: Vec3;
}

type Turn = (v: Vec3) => Vec3;

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The smallest turn that takes direction `a` to direction `b`; both of length 1 */
function turnTo(a: Vec3, b: Vec3): Turn {
  const c = dot(a, b);
  // Straight back: half a turn around the vertical
  if (c < -0.999) return ([x, y, z]) => [-x, y, -z];
  const v: Vec3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

  return (p) => {
    const k = dot(v, p) / (1 + c);

    return [c * p[0] + v[1] * p[2] - v[2] * p[1] + k * v[0], c * p[1] + v[2] * p[0] - v[0] * p[2] + k * v[1], c * p[2] + v[0] * p[1] - v[1] * p[0] + k * v[2]];
  };
}

/** How far along a line each of its points is, 0 to 1 */
function along(points: readonly Vec3[]): number[] {
  let sum = 0;
  const at = points.map((p, i) => {
    const q = points[Math.max(0, i - 1)];
    sum += Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);

    return sum;
  });

  return at.map((s) => s / (sum || 1));
}

/** A thing at an end of a cable, taken with it from `from` to `to` */
export function follow<T extends Tip>(thing: T, from: Tip, to: Tip): T {
  const turn = turnTo(from.out, to.out);
  const [x, y, z] = turn([thing.at[0] - from.at[0], thing.at[1] - from.at[1], thing.at[2] - from.at[2]]);

  return { ...thing, at: [x + to.at[0], y + to.at[1], z + to.at[2]], out: turn(thing.out) };
}

/** The same tip, `stiff` meters further out: where the cable behind a plug can bend */
export const behind = ({ at, out }: Tip, stiff: number): Tip => ({ at: [at[0] + out[0] * stiff, at[1] + out[1] * stiff, at[2] + out[2] * stiff], out });

/** How far an arc keeps going the way it leaves a plug, meters */
export const LEAVES_M = 0.09;

/** A curve between two plugs that leaves both of them straight. `aside` is how far its middle goes to one side. */
export function arc(a: Tip, b: Tip, count: number, leaves = LEAVES_M, aside: Vec3 = [0, 0, 0]): Vec3[] {
  const pull = ({ at, out }: Tip, axis: 0 | 1 | 2): number => at[axis] + out[axis] * leaves;

  return Array.from({ length: count }, (_, i): Vec3 => {
    const t = i / (count - 1);
    const s = 1 - t;
    const on = (axis: 0 | 1 | 2): number =>
      s ** 3 * a.at[axis] + 3 * s * s * t * pull(a, axis) + 3 * s * t * t * pull(b, axis) + t ** 3 * b.at[axis] + (4 * s * t) ** 2 * aside[axis];

    return [on(0), on(1), on(2)];
  });
}

/** Points of a feed line between two points of its way, and on the table */
const PER_LEG = 10;

/** The line from an antenna along `way`, and on in one arc to the plug at the other end */
export function feedLine(antenna: Tip, way: readonly Vec3[], other: Tip): Vec3[] {
  const from: Vec3 = [antenna.at[0] + antenna.out[0] * LEAVES_M, antenna.at[1] + antenna.out[1] * LEAVES_M, antenna.at[2] + antenna.out[2] * LEAVES_M];
  const marks = [antenna.at, from, ...way];
  const [last, before] = [marks[marks.length - 1], marks[marks.length - 2]];
  const line: Vec3[] = [];
  for (let i = 0; i < marks.length - 1; i++) {
    const [a, b, c, d] = [marks[Math.max(0, i - 1)], marks[i], marks[i + 1], marks[Math.min(marks.length - 1, i + 2)]];
    // The slopes are held to the length of the leg, so a short leg beside a long one does not loop
    const leg = Math.hypot(c[0] - b[0], c[1] - b[1], c[2] - b[2]);
    const slope = (p: Vec3, q: Vec3): Vec3 => {
      const span = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) || 1;

      return [((q[0] - p[0]) * leg) / span, ((q[1] - p[1]) * leg) / span, ((q[2] - p[2]) * leg) / span];
    };
    const [m, n] = [slope(a, c), slope(b, d)];
    for (let k = 0; k < PER_LEG; k++) {
      const t = k / PER_LEG;
      const [h0, h1, g0, g1] = [2 * t ** 3 - 3 * t * t + 1, -2 * t ** 3 + 3 * t * t, t ** 3 - 2 * t * t + t, t ** 3 - t * t];
      const on = (axis: 0 | 1 | 2): number => h0 * b[axis] + h1 * c[axis] + g0 * m[axis] + g1 * n[axis];
      // Not under the lower end of the leg: the grass
      line.push([on(0), Math.max(on(1), Math.min(b[1], c[1])), on(2)]);
    }
  }
  const run = Math.hypot(last[0] - before[0], last[1] - before[1], last[2] - before[2]) || 1;
  const on: Vec3 = [(last[0] - before[0]) / run, (last[1] - before[1]) / run, (last[2] - before[2]) / run];

  return [...line, ...arc({ at: last, out: on }, other, PER_LEG * 2)];
}

/** Straight piece of a line behind each plug, meters */
const TAIL_M = 0.075;
/** Points of a bent line */
const BENT_POINTS = 48;

/**
 * Takes the line with its ends: each half follows its own end, and the middle goes between the two. The straight pieces
 * behind the plugs stay straight. Nothing goes under `floor`.
 */
export function bend(points: readonly Vec3[], from: readonly Tip[], to: readonly Tip[], floor: number): Vec3[] {
  const moved = (at: Vec3, i: number): Vec3 => follow({ at, out: from[i].out }, from[i], to[i]).at;
  const line = spread(points, BENT_POINTS);
  const length = line.reduce((sum, p, i) => sum + (i ? Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1], p[2] - line[i - 1][2]) : 0), 0);
  const tail = Math.min(0.3, TAIL_M / (length || 1));

  return line.map((p, i) => {
    const t = Math.min(1, Math.max(0, (i / (BENT_POINTS - 1) - tail) / (1 - 2 * tail)));
    const [[x, y, z]] = between([moved(p, 0)], [moved(p, 1)], t * t * (3 - 2 * t));

    // Points that were lower before, such as in a plug, may stay so
    return [x, Math.max(y, Math.min(floor, p[1])), z];
  });
}

/** `count` points at even distances on the line */
export function spread(points: readonly Vec3[], count: number): Vec3[] {
  const at = along(points);
  let k = 1;

  return Array.from({ length: count }, (_, i): Vec3 => {
    const t = i / (count - 1);
    while (k < at.length - 1 && at[k] < t) {
      k++;
    }
    const [a, b] = [points[k - 1], points[k]];
    const f = Math.min(1, Math.max(0, (t - at[k - 1]) / (at[k] - at[k - 1] || 1)));

    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
  });
}

/** A line between two lines of the same number of points: `t` is 0 at the first and 1 at the second */
export const between = (a: readonly Vec3[], b: readonly Vec3[], t: number): Vec3[] =>
  a.map((p, i) => [p[0] + (b[i][0] - p[0]) * t, p[1] + (b[i][1] - p[1]) * t, p[2] + (b[i][2] - p[2]) * t]);
