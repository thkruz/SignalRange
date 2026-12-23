import { along, cross, dist, dot, type P, sub, unit } from './path';

const ALONG = (points: readonly P[], i: number): P => unit(sub(points[Math.min(points.length - 1, i + 1)], points[Math.max(0, i - 1)]));

/**
 * The direction of the wide side of a waveguide at every point. It lies front to back in the plane of the run, and is
 * carried around the bends without a twist.
 */
export function guideSides(points: readonly P[]): P[] {
  const sides = new Array<P>(points.length);
  // Starts on the longest piece that is level across or upright
  let start = 0;
  let longest = 0;
  for (let i = 1; i < points.length; i++) {
    const d = unit(sub(points[i], points[i - 1]));
    const length = dist(points[i], points[i - 1]);
    if (Math.abs(d[2]) < 0.1 && length > longest) {
      [start, longest] = [i, length];
    }
  }
  sides[start] = [0, 0, 1];
  const carry = (from: number, to: number): void => {
    const d = ALONG(points, to);
    const s = along(sides[from], d, -dot(sides[from], d));
    const turn = dot(s, s) > 1e-6 ? s : cross(d, ALONG(points, from));
    sides[to] = unit(turn);
  };
  for (let i = start + 1; i < points.length; i++) {
    carry(i - 1, i);
  }
  for (let i = start - 1; i >= 0; i--) {
    carry(i + 1, i);
  }

  return sides;
}
