/** Points in millimeters. All geometry of the cables goes through these few helpers. */
export type P = readonly [x: number, y: number, z: number];

export const add = (a: P, b: P): P => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: P, k: number): P => [a[0] * k, a[1] * k, a[2] * k];
export const along = (a: P, d: P, k: number): P => [a[0] + d[0] * k, a[1] + d[1] * k, a[2] + d[2] * k];
export const dot = (a: P, b: P): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: P, b: P): P => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const dist = (a: P, b: P): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const unit = (a: P): P => mul(a, 1 / (Math.hypot(...a) || 1));

/** A corner of a cable. `stage` says which choice of the router put it there. */
export interface Corner {
  readonly at: P;
  readonly stage: number;
  /** Overrides the bend radius of the cable */
  readonly bend?: number;
}

export interface Curve {
  readonly points: P[];
  /** Stage of the piece from this point to the next */
  readonly stages: number[];
  readonly length: number;
  /** Stages where the bend had to be tighter than allowed, with the radius that was left */
  readonly tight: { stage: number; radius: number }[];
}

const ARC_STEP = Math.PI / 10;
const SAME = 0.05;

/** Straight pieces joined by circular arcs, so the bend radius is exact and not a matter of luck */
export function bendThrough(corners: readonly Corner[], bend: number): Curve {
  const c = corners.filter((k, i) => i === 0 || i === corners.length - 1 || dist(k.at, corners[i - 1].at) > SAME);
  const n = c.length;
  const reach = new Array<number>(n).fill(0);
  const half = new Array<number>(n).fill(0);
  const room = new Array<number>(n).fill(0);
  const way: P[] = [];
  for (let i = 0; i < n - 1; i++) {
    way.push(unit(sub(c[i + 1].at, c[i].at)));
    room[i] = dist(c[i + 1].at, c[i].at);
  }
  for (let i = 1; i < n - 1; i++) {
    half[i] = Math.acos(Math.max(-1, Math.min(1, dot(way[i - 1], way[i])))) / 2;
    reach[i] = half[i] < 0.004 ? 0 : (c[i].bend ?? bend) * Math.min(1e4, Math.tan(half[i]));
  }
  const share = reach.map((r, i) => {
    if (!r) {
      return 1;
    }
    const before = room[i - 1] / (r + reach[i - 1]);
    const after = room[i] / (r + reach[i + 1]);

    return Math.min(1, before, after);
  });
  const points: P[] = [c[0].at];
  const stages: number[] = [];
  const tight: Curve['tight'] = [];
  for (let i = 1; i < n - 1; i++) {
    if (!reach[i]) {
      continue;
    }
    const want = c[i].bend ?? bend;
    const radius = want * share[i];
    if (share[i] < 0.97) {
      tight.push({ stage: c[i].stage, radius });
    }
    const t = reach[i] * share[i];
    const start = along(c[i].at, way[i - 1], -t);
    const inward = unit(sub(way[i], mul(way[i - 1], dot(way[i - 1], way[i]))));
    const center = along(start, inward, radius);
    const steps = Math.max(1, Math.ceil((half[i] * 2) / ARC_STEP));
    if (dist(points[points.length - 1], start) > SAME) {
      points.push(start);
      stages.push(c[i - 1].stage);
    }
    for (let s = 1; s <= steps; s++) {
      const a = (half[i] * 2 * s) / steps;
      points.push(along(along(center, inward, -radius * Math.cos(a)), way[i - 1], radius * Math.sin(a)));
      stages.push(c[i].stage);
    }
  }
  if (dist(points[points.length - 1], c[n - 1].at) > SAME) {
    points.push(c[n - 1].at);
    stages.push(c[Math.max(0, n - 2)].stage);
  }
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    length += dist(points[i], points[i - 1]);
  }

  return { points, stages, length, tight };
}

/** Radius of the circle through three neighboring points, the tightest along the line; Infinity for a straight one */
export function tightestBend(points: readonly P[]): number {
  let least = Number.POSITIVE_INFINITY;
  for (let i = 1; i < points.length - 1; i++) {
    const [a, b, k] = [dist(points[i - 1], points[i]), dist(points[i], points[i + 1]), dist(points[i - 1], points[i + 1])];
    const turn = Math.hypot(...cross(sub(points[i], points[i - 1]), sub(points[i + 1], points[i])));
    if (turn > a * b * 0.02) {
      least = Math.min(least, (a * b * k) / (2 * turn));
    }
  }

  return least;
}

/** Shortest distance between two straight pieces, squared */
export function gapSquared(p: P, q: P, a: P, b: P): number {
  const [ux, uy, uz] = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
  const [vx, vy, vz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const [wx, wy, wz] = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const uu = ux * ux + uy * uy + uz * uz;
  const vv = vx * vx + vy * vy + vz * vz;
  const uv = ux * vx + uy * vy + uz * vz;
  const uw = ux * wx + uy * wy + uz * wz;
  const vw = vx * wx + vy * wy + vz * wz;
  const d = uu * vv - uv * uv;
  let s = d > 1e-9 * uu * vv ? Math.max(0, Math.min(1, (uv * vw - vv * uw) / d)) : 0;
  let t = vv ? (uv * s + vw) / vv : 0;
  if (t < 0 || t > 1) {
    t = t < 0 ? 0 : 1;
    s = uu ? Math.max(0, Math.min(1, (uv * t - uw) / uu)) : 0;
  }
  const [x, y, z] = [wx + ux * s - vx * t, wy + uy * s - vy * t, wz + uz * s - vz * t];

  return x * x + y * y + z * z;
}
