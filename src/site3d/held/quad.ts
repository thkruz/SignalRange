/**
 * @file quad - Lays a flat HTML element exactly over four corners of a picture
 */

export type Point = readonly [number, number];
/** Top left, top right, bottom right, bottom left */
export type Quad = readonly [Point, Point, Point, Point];

/** The CSS `matrix3d` that puts an element of this size (transform origin 0 0) on the four corners */
export function quadMatrix(width: number, height: number, quad: Quad): string {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = quad;
  const [dx1, dy1, dx2, dy2] = [x1 - x2, y1 - y2, x3 - x2, y3 - y2];
  const [sx, sy] = [x0 - x1 + x2 - x3, y0 - y1 + y2 - y3];
  const det = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / det;
  const h = (dx1 * sy - sx * dy1) / det;
  const a = (x1 - x0 + g * x1) / width;
  const b = (x3 - x0 + h * x3) / height;
  const d = (y1 - y0 + g * y1) / width;
  const e = (y3 - y0 + h * y3) / height;

  return `matrix3d(${[a, d, 0, g / width, b, e, 0, h / height, 0, 0, 1, 0, x0, y0, 0, 1].map((v) => Number(v.toFixed(9))).join(',')})`;
}

/** Element size that keeps text near its natural size: the mean length of opposite edges */
export function quadSize(quad: Quad): [number, number] {
  const len = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

  return [Math.round((len(quad[0], quad[1]) + len(quad[3], quad[2])) / 2), Math.round((len(quad[0], quad[3]) + len(quad[1], quad[2])) / 2)];
}
