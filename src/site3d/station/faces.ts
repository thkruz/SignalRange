/**
 * @file faces - The flat front of a thing in the rooms, and whether somebody who looks meets it
 * @description Pure. A front stands upright, between two opposite corners.
 */

import type { Vec3 } from '@app/site3d/layout/site-layout';

export type Face = readonly [Vec3, Vec3];

/** The four corners of a front, one after the other around it */
export const cornersOf = ([[x0, y0, z0], [x1, y1, z1]]: Face): readonly Vec3[] => [
  [x0, y0, z0],
  [x1, y0, z1],
  [x1, y1, z1],
  [x0, y1, z0],
];

/** How far away the look meets the front, in lengths of `along`. Undefined when it goes past. */
export function distanceTo([a, b]: Face, from: Vec3, along: Vec3): number | undefined {
  const [wide, deep] = [b[0] - a[0], b[2] - a[2]];
  const across = along[2] * wide - along[0] * deep;
  if (Math.abs(across) < 1e-9) return undefined;
  const far = ((a[2] - from[2]) * wide - (a[0] - from[0]) * deep) / across;
  if (far <= 0) return undefined;
  const share = ((from[0] + along[0] * far - a[0]) * wide + (from[2] + along[2] * far - a[2]) * deep) / (wide * wide + deep * deep);
  const height = from[1] + along[1] * far;

  return share >= 0 && share <= 1 && height >= Math.min(a[1], b[1]) && height <= Math.max(a[1], b[1]) ? far : undefined;
}
