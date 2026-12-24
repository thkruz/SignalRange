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

/** Takes the line with its ends: each half follows its own end, and the middle goes between the two. Nothing goes under `floor`. */
export function bend(points: readonly Vec3[], from: readonly Tip[], to: readonly Tip[], floor: number): Vec3[] {
  const turns = from.map((f, i) => turnTo(f.out, to[i].out));
  const moved = (p: Vec3, i: number): Vec3 => {
    const { at } = from[i];
    const [x, y, z] = turns[i]([p[0] - at[0], p[1] - at[1], p[2] - at[2]]);

    return [x + to[i].at[0], y + to[i].at[1], z + to[i].at[2]];
  };

  return along(points).map((t, i) => {
    const w = t * t * (3 - 2 * t);
    const [[x, y, z]] = between([moved(points[i], 0)], [moved(points[i], 1)], w);

    // Points that were lower before, such as in a plug, may stay so
    return [x, Math.max(y, Math.min(floor, points[i][1])), z];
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
