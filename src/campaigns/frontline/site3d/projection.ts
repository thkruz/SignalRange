/**
 * @file projection - Screen outlines of 3D things, in the 0..1 image space the site overlays use
 * @description Pure math (no three.js), so hotspots, close-up regions and cables of the 3D site can be tested without a GPU.
 */

import type { SiteShape } from '@app/physical/ui/site-types';

export type Vec3 = readonly [number, number, number];
export type Point2 = [number, number];
/** Column-major 4 x 4 matrix (projection times view), as three.js stores it */
export type Matrix4Elements = ArrayLike<number>;

/** Things closer than this to the eye plane are not drawn (meters) */
const NEAR_W = 0.02;

/** World point to 0..1 image space (y down); null when it is behind the eye */
export function projectPoint(m: Matrix4Elements, [x, y, z]: Vec3): Point2 | null {
  const w = m[3] * x + m[7] * y + m[11] * z + m[15];
  if (w < NEAR_W) {
    return null;
  }

  return [((m[0] * x + m[4] * y + m[8] * z + m[12]) / w) * 0.5 + 0.5, 0.5 - ((m[1] * x + m[5] * y + m[9] * z + m[13]) / w) * 0.5];
}

/** Convex hull (monotone chain), counted around once without repeating the first point */
export function convexHull(points: Point2[]): Point2[] {
  if (points.length < 3) {
    return [...points];
  }
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: Point2[]): Point2[] => {
    const out: Point2[] = [];
    for (const p of list) {
      while (out.length > 1) {
        const [a, b] = [out[out.length - 2], out[out.length - 1]];
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) {
          break;
        }
        out.pop();
      }
      out.push(p);
    }
    out.pop();

    return out;
  };

  return [...half(sorted), ...half(sorted.reverse())];
}

/** Cut a convex outline to the picture (0..1 on both axes) */
export function clipToFrame(polygon: Point2[]): Point2[] {
  let out = polygon;
  for (const [axis, limit, sign] of [
    [0, 0, 1],
    [0, 1, -1],
    [1, 0, 1],
    [1, 1, -1],
  ] as const) {
    const inside = (p: Point2): number => (p[axis] - limit) * sign;
    const next: Point2[] = [];
    out.forEach((p, i) => {
      const q = out[(i + 1) % out.length];
      const [a, b] = [inside(p), inside(q)];
      if (a >= 0) {
        next.push(p);
      }
      if (a >= 0 !== b >= 0) {
        const t = a / (a - b);
        next.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
    });
    out = next;
  }

  return out;
}

export function polygonArea(p: Point2[]): number {
  return Math.abs(p.reduce((sum, [x, y], i) => sum + x * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * y, 0)) / 2;
}

/** Area centroid of an outline (the mean of its corners when it is flat) */
export function polygonCentre(p: Point2[]): Point2 {
  let [area, cx, cy] = [0, 0, 0];
  p.forEach(([x, y], i) => {
    const [u, v] = p[(i + 1) % p.length];
    const k = x * v - u * y;
    area += k;
    cx += (x + u) * k;
    cy += (y + v) * k;
  });
  if (Math.abs(area) < 1e-9) {
    return [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length];
  }

  return [cx / (3 * area), cy / (3 * area)];
}

/**
 * Outline of a set of world points as a clickable shape. Tiny things (a socket seen from far) grow to `minSize`
 * across so they stay easy to hit. Null when nothing of it is in the picture.
 */
export function outlineOf(m: Matrix4Elements, points: readonly Vec3[], aspect: number, minSize = 0.03): SiteShape | null {
  const flat: Point2[] = [];
  for (const p of points) {
    const q = projectPoint(m, p);
    if (q) {
      flat.push(q);
    }
  }
  const hull = clipToFrame(convexHull(flat));
  if (hull.length < 3) {
    return null;
  }
  const xs = hull.map((p) => p[0]);
  const ys = hull.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const minH = minSize * aspect;
  if (x1 - x0 < minSize || y1 - y0 < minH) {
    const [w, h] = [Math.max(x1 - x0, minSize), Math.max(y1 - y0, minH)];

    return { kind: 'rect', x: (x0 + x1 - w) / 2, y: (y0 + y1 - h) / 2, w, h };
  }

  return { kind: 'poly', points: hull };
}

/** The longest stretch of a cable that is in the picture, with the share of its length where that stretch starts and ends */
export function visibleRun(m: Matrix4Elements, path: readonly Vec3[]): { points: Point2[]; from: number; to: number } | null {
  let best: { start: number; points: Point2[] } = { start: 0, points: [] };
  let run: { start: number; points: Point2[] } = { start: 0, points: [] };
  path.forEach((p, i) => {
    const q = projectPoint(m, p);
    if (q && q[0] > -0.02 && q[0] < 1.02 && q[1] > -0.02 && q[1] < 1.02) {
      if (run.points.length === 0) {
        run.start = i;
      }
      run.points.push(q);
      if (run.points.length > best.points.length) {
        best = run;
      }
    } else {
      run = { start: 0, points: [] };
    }
  });
  if (best.points.length < 2) {
    return null;
  }

  return { points: best.points, from: best.start / (path.length - 1), to: (best.start + best.points.length - 1) / (path.length - 1) };
}
