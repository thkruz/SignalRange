import type { Vec3 } from './site-layout';

/** Rows of a 3 x 3 matrix. A mirrored part has a negative determinant. */
export type Turn = readonly [Vec3, Vec3, Vec3];

export interface Pose {
  readonly at: Vec3;
  readonly turn: Turn;
}

export const NO_TURN: Turn = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

export const turned = (turn: Turn, v: Vec3): Vec3 => [dot(turn[0], v), dot(turn[1], v), dot(turn[2], v)];

const product = (a: Turn, b: Turn): Turn => {
  const [x, y, z] = [0, 1, 2].map((i): Vec3 => [b[0][i], b[1][i], b[2][i]]);
  const row = (r: Vec3): Vec3 => [dot(r, x), dot(r, y), dot(r, z)];

  return [row(a[0]), row(a[1]), row(a[2])];
};

/** Degrees, applied Y, then X, then Z: the `YXZ` order of three.js */
export function turnOf([x, y, z]: Vec3, isMirrored = false): Turn {
  const [cx, cy, cz] = [x, y, z].map((deg) => Math.cos((deg * Math.PI) / 180));
  const [sx, sy, sz] = [x, y, z].map((deg) => Math.sin((deg * Math.PI) / 180));
  const m = isMirrored ? -1 : 1;

  return [
    [m * (cy * cz + sy * sx * sz), sy * sx * cz - cy * sz, sy * cx],
    [m * cx * sz, cx * cz, -sx],
    [m * (cy * sx * sz - sy * cz), sy * sz + cy * sx * cz, cy * cx],
  ];
}

/** A pose measured from `parent`, in the space `parent` is measured in */
export const within = (parent: Pose, child: Pose): Pose => ({ at: add(parent.at, turned(parent.turn, child.at)), turn: product(parent.turn, child.turn) });

export const unit = (v: Vec3): Vec3 => {
  const length = Math.hypot(...v);

  return [v[0] / length, v[1] / length, v[2] / length];
};
