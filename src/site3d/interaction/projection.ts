/**
 * @file projection - Where 3D things are on screen, in the 0..1 image space the site overlays use
 * @description Pure math (no three.js), so the overlay of the 3D site can be tested without a GPU.
 */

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
