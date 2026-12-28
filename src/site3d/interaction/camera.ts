/**
 * @file camera - Where the player stands and looks in a 3D place
 * @description Pure math in world axes (x right, y up, z toward the camp's south), so views can be tested without a GPU.
 */

import type { Point2, Vec3 } from './projection';

export interface Pose {
  from: Vec3;
  /** Radians, three.js order YXZ: 0 looks along -z, positive turns left */
  yaw: number;
  /** Radians, positive looks up */
  pitch: number;
  /** Degrees, top to bottom of the picture */
  fov: number;
  /** Set for a close look at something: dragging walks around it instead of turning the head */
  pivot?: Vec3;
}

const DEG = Math.PI / 180;
/** The eye never goes below this height (meters) */
const FLOOR = 0.07;
const LOOK_FOV = 30;
/** The widest lens of a close look in a small room */
const MAX_FOV = 60;
/** Stands and looks are framed for this picture shape; narrower windows see a wider angle instead of losing the sides */
const FRAMED_ASPECT = 1.6;

export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const distance = (a: Vec3, b: Vec3): number => Math.hypot(...sub(a, b));

const facing = (from: Vec3, to: Vec3): { yaw: number; pitch: number } => {
  const [x, y, z] = sub(to, from);

  return { yaw: Math.atan2(-x, -z), pitch: Math.atan2(y, Math.hypot(x, z)) };
};

const fitFov = (fov: number, aspect: number): number => (aspect >= FRAMED_ASPECT ? fov : Math.min(95, (2 * Math.atan((Math.tan((fov * DEG) / 2) * FRAMED_ASPECT) / aspect)) / DEG));

export const standPose = (from: Vec3, to: Vec3, fov: number, aspect: number): Pose => ({ from, ...facing(from, to), fov: fitFov(fov, aspect) });

/** Where the eye may be: two corners of a room, a little in from its walls */
export interface EyeRoom {
  readonly low: Vec3;
  readonly high: Vec3;
}

/** From where the eye may be to the face of a wall, and a little into it for what hangs there */
const TO_WALL = 0.15;
export const isInRoom = (at: Vec3, { low, high }: EyeRoom): boolean => at.every((n, i) => n > low[i] - TO_WALL && n < high[i] + TO_WALL);

/**
 * Look at a point from direction `dir`, with `size` meters of the scene in the height of the picture. In a room too small
 * to step back that far, the eye stops at the wall and the lens is wider instead. What is outside the room is looked at from outside.
 */
export function lookPose(at: Vec3, dir: Vec3, size: number, aspect: number, room?: EyeRoom): Pose {
  const free = size / 2 / Math.tan((LOOK_FOV * DEG) / 2) / Math.hypot(...dir);
  const far = room && isInRoom(at, room) ? Math.min(free, ...dir.map((d, i) => (d === 0 ? Infinity : Math.max(0, ((d > 0 ? room.high[i] : room.low[i]) - at[i]) / d)))) : free;
  const from: Vec3 = [at[0] + dir[0] * far, Math.max(FLOOR, at[1] + dir[1] * far), at[2] + dir[2] * far];
  const fov = far < free && far > 0 ? Math.min(MAX_FOV, (2 * Math.atan(size / 2 / (far * Math.hypot(...dir)))) / DEG) : LOOK_FOV;

  return { ...standPose(from, at, fov, aspect), pivot: at };
}

/** The pose after dragging by some yaw and pitch: around the pivot, or turning the head */
export function turned(pose: Pose, yaw: number, pitch: number): Pose {
  if (!pose.pivot) {
    return { ...pose, yaw: pose.yaw + yaw, pitch: Math.max(-1.45, Math.min(1.45, pose.pitch + pitch)) };
  }
  const p = pose.pivot;
  const [x, y, z] = sub(pose.from, p);
  const r = Math.hypot(x, y, z);
  const az = Math.atan2(x, z) + yaw;
  const el = Math.max(-0.2, Math.min(1.5, Math.asin(y / r) - pitch));
  const from: Vec3 = [p[0] + r * Math.cos(el) * Math.sin(az), Math.max(FLOOR, p[1] + r * Math.sin(el)), p[2] + r * Math.cos(el) * Math.cos(az)];

  return { ...pose, from, ...facing(from, p) };
}

/** Projection times view, column-major */
export function viewProjection(pose: Pose, aspect: number): number[] {
  const [cy, sy, cp, sp] = [Math.cos(pose.yaw), Math.sin(pose.yaw), Math.cos(pose.pitch), Math.sin(pose.pitch)];
  const right: Vec3 = [cy, 0, -sy];
  const up: Vec3 = [sy * sp, cp, cy * sp];
  const back: Vec3 = [sy * cp, -sp, cy * cp];
  const f = 1 / Math.tan((pose.fov * DEG) / 2);
  const dot = (a: Vec3): number => a[0] * pose.from[0] + a[1] * pose.from[1] + a[2] * pose.from[2];
  const row = (a: Vec3, k: number): number[] => [a[0] * k, a[1] * k, a[2] * k, -dot(a) * k];
  // Depth is not used by the overlay: the third row is the plain distance
  const rows = [row(right, f / aspect), row(up, f), row(back, -1), row(back, -1)];

  return [0, 1, 2, 3].flatMap((c) => rows.map((r) => r[c]));
}

const ease = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** A walk from one pose to another, through `via` when there is something in between (a door). Looks at close things are quick. */
export function walk(a: Pose, b: Pose, via: Vec3[] = []): { seconds: number; at: (t: number) => Pose } {
  const stops = [a.from, ...via, b.from];
  const marks = [0];
  for (let i = 1; i < stops.length; i++) {
    marks.push(marks[i - 1] + distance(stops[i - 1], stops[i]));
  }
  const total = marks[marks.length - 1];
  const turn = Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw));
  const place = (s: number): Vec3 => {
    const i = Math.max(
      1,
      marks.findIndex((m) => m >= s - 1e-9)
    );
    const [p, q] = [stops[i - 1], stops[i]];
    const span = marks[i] - marks[i - 1];
    const k = span > 0 ? (s - marks[i - 1]) / span : 1;

    return [mix(p[0], q[0], k), mix(p[1], q[1], k), mix(p[2], q[2], k)];
  };
  // Rounds the corners of the walk: the mean of the places a little before and after
  const smooth = (s: number): Vec3 => {
    const r = Math.min(0.9, s, total - s);
    const spots = [-1, -0.5, 0, 0.5, 1].map((k) => place(s + k * r));

    return [0, 1, 2].map((k) => spots.reduce((sum, p) => sum + p[k], 0) / spots.length) as unknown as Vec3;
  };

  return {
    seconds: via.length > 0 ? Math.max(0.55, Math.min(2.4, total / 4.5 + Math.abs(turn) * 0.25)) : Math.max(0.28, Math.min(1.2, total / 9 + Math.abs(turn) * 0.125)),
    at: (t) => {
      if (t >= 1) {
        return b;
      }
      const k = ease(t);
      // Through a door the head turns late, once the player is on the other side
      const w = via.length > 0 ? ease(Math.max(0, (t - 0.4) / 0.6)) : k;

      return { from: smooth(k * total), yaw: a.yaw + turn * w, pitch: mix(a.pitch, b.pitch, w), fov: mix(a.fov, b.fov, k) };
    },
  };
}

/** Point at a share (0..1) of a path's length, with its direction there */
export function alongPath(path: readonly Vec3[], share: number): { at: Vec3; dir: Vec3 } {
  const lengths = path.map((p, i) => (i === 0 ? 0 : distance(path[i - 1], p)));
  const total = lengths.reduce((s, l) => s + l, 0);
  let left = Math.max(0, Math.min(1, share)) * total;
  for (let i = 1; i < path.length; i++) {
    if (left <= lengths[i] || i === path.length - 1) {
      const k = lengths[i] > 0 ? Math.min(1, left / lengths[i]) : 0;
      const d = sub(path[i], path[i - 1]);
      const n = Math.hypot(...d) || 1;

      return { at: [0, 1, 2].map((c) => path[i - 1][c] + d[c] * k) as unknown as Vec3, dir: [d[0] / n, d[1] / n, d[2] / n] };
    }
    left -= lengths[i];
  }

  return { at: path[0], dir: [1, 0, 0] };
}

export const inFrame = ([x, y]: Point2, margin = 0.02): boolean => x > margin && x < 1 - margin && y > margin && y < 1 - margin;
