/**
 * @file River scene
 * @description Draws what the spacecraft camera sees over Alder Narrows, a made-up
 * river reach on real ground (ground-map.ts). The camera view comes from the simulated spacecraft, so a picture
 * taken while it still turns shows whatever ground, or sky, is really in front of
 * the lens. Pure pixels, no canvas: tests can look at them too.
 */

import { type GroundMap, groundAt } from './ground-map';
import type { PayloadCameraView } from './payload-session-api';

type Vec3 = readonly [number, number, number];

export interface GroundPoint {
  latDeg: number;
  lonDeg: number;
}

export interface RiverSceneOptions {
  /** Middle of the scene. The river passes through it, and is narrowest there. */
  narrows: GroundPoint;
  /** Water held back above the narrows: 0 for a normal spring, 1 for the flood before its crest. */
  flood: number;
  /** Finest first. */
  maps: readonly GroundMap[];
}

const EARTH_KM = 6378.137;
const FLATTENING = 1 / 298.257223563;
/** Flat sea, as the ellipsoid the spacecraft reports its position against. */
const POLAR_KM = EARTH_KM * (1 - FLATTENING);
const RAD = Math.PI / 180;

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => {
  const n = Math.hypot(...a);
  return [a[0] / n, a[1] / n, a[2] / n];
};
const clamp01 = (x: number): number => Math.max(0, Math.min(1, x));
const smooth = (from: number, to: number, x: number): number => {
  const t = clamp01((x - from) / (to - from));
  return t * t * (3 - 2 * t);
};

/** Earth-fixed position on the ellipsoid. */
export function groundPosition({ latDeg, lonDeg }: GroundPoint): Vec3 {
  const e2 = FLATTENING * (2 - FLATTENING);
  const lat = latDeg * RAD;
  const lon = lonDeg * RAD;
  const n = EARTH_KM / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
  return [n * Math.cos(lat) * Math.cos(lon), n * Math.cos(lat) * Math.sin(lon), n * (1 - e2) * Math.sin(lat)];
}

/**
 * Where a ground point is in the picture, from -1 (left, bottom) to 1 (right, top).
 * Null when it is behind the camera or on the far side of the Earth.
 */
export function inPicture(view: PayloadCameraView, point: GroundPoint): { x: number; y: number } | null {
  const ground = groundPosition(point);
  const toPoint: Vec3 = [ground[0] - view.positionKm[0], ground[1] - view.positionKm[1], ground[2] - view.positionKm[2]];
  const depth = dot(toPoint, view.look);
  if (depth <= 0 || dot(toPoint, ground) >= 0) {
    return null;
  }
  const halfWidth = Math.tan((view.fovDeg / 2) * RAD);
  const right = cross(view.look, view.up);
  return {
    x: dot(toPoint, right) / depth / halfWidth,
    y: dot(toPoint, view.up) / depth / (halfWidth * (view.heightPx / view.widthPx)),
  };
}

/** True when the point is in the picture and not on its very edge. */
export function isInPicture(view: PayloadCameraView, point: GroundPoint): boolean {
  const at = inPicture(view, point);
  return at !== null && Math.abs(at.x) <= 0.95 && Math.abs(at.y) <= 0.95;
}

/** Repeatable value noise. */
function hash(x: number, y: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function noise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const top = hash(ix, iy) * (1 - ux) + hash(ix + 1, iy) * ux;
  const bottom = hash(ix, iy + 1) * (1 - ux) + hash(ix + 1, iy + 1) * ux;
  return top * (1 - uy) + bottom * uy;
}

function fractal(x: number, y: number, octaves: number): number {
  let sum = 0;
  let weight = 0.5;
  let scale = 1;
  for (let i = 0; i < octaves; i++) {
    sum += weight * noise(x * scale + i * 17.3, y * scale - i * 9.7);
    weight *= 0.5;
    scale *= 2.03;
  }
  return sum / (1 - 0.5 ** octaves);
}

/** North coordinate of the river's middle, km, at an east coordinate. It runs west to east and passes 0, 0. */
const course = (x: number): number => 26 * (Math.sin(x / 47 + 0.6) - Math.sin(0.6)) + 9 * (Math.sin(x / 17) - 0) + 3.2 * Math.sin(x / 6.3) + 1.1 * Math.sin(x / 2.4);

/** Half the width of the normal river, km. */
const halfWidthAt = (x: number): number => 0.4 + 1.3 * smooth(2, 16, Math.abs(x)) + 0.35 * Math.sin(x / 9) * smooth(8, 30, Math.abs(x));

type Rgb = [number, number, number];
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

const RIVER: Rgb = [58, 66, 62];
const FLOOD: Rgb = [134, 116, 88];
const CLOUD: Rgb = [232, 236, 240];
const HAZE: Rgb = [138, 168, 200];

/** The map is a dark, haze-free average. A camera in space takes a brighter and paler picture. */
function asSeenFromSpace([red, green, blue]: Rgb): Rgb {
  const gray = 0.3 * red + 0.59 * green + 0.11 * blue;
  const tone = (value: number): number => 255 * (0.03 + 1.25 * ((0.82 * value + 0.18 * gray) / 255) ** 0.78);
  return [tone(red), tone(green), tone(blue)];
}

/** Paints the river at x km east and y km north of the narrows over the ground. */
function withRiver(ground: Rgb, x: number, y: number, flood: number): Rgb {
  let color = ground;
  const middle = course(x);
  const slant = (course(x + 0.2) - course(x - 0.2)) / 0.4;
  const across = Math.abs(y - middle) / Math.sqrt(1 + slant * slant);
  const half = halfWidthAt(x);
  // Held back above the narrows (west of it), widest a little way up, with ragged shores
  const held = flood * smooth(0.5, -9, x) * smooth(-85, -16, x);
  if (held > 0 && across < 25) {
    const reach = half + held * (3.5 + 26 * Math.max(0, fractal(x / 9 + 3, y / 9 - 5, 4) - 0.38));
    color = mix(color, FLOOD, smooth(reach + 0.35, reach - 0.25, across));
  }
  color = mix(color, mix(RIVER, FLOOD, 0.35 + 0.55 * flood), 0.85 * smooth(half + 0.25, half - 0.15, across));
  return color;
}

function cloudAt(x: number, y: number): number {
  // The river desk waits for a clear middle: cloud only thickens away from the narrows
  const cover = fractal(x / 42 - 11, y / 30 + 71, 4) - 0.3 * smooth(105, 55, Math.hypot(x, y)) + 0.08 * smooth(100, 300, Math.hypot(x, y));
  return smooth(0.6, 0.74, cover);
}

/** RGBA pixels, row by row from the top left. */
export function drawRiverScene(view: PayloadCameraView, { narrows, flood, maps }: RiverSceneOptions): Uint8ClampedArray<ArrayBuffer> {
  const { widthPx, heightPx } = view;
  const pixels = new Uint8ClampedArray(widthPx * heightPx * 4);
  const origin = groundPosition(narrows);
  const lat = narrows.latDeg * RAD;
  const lon = narrows.lonDeg * RAD;
  const east: Vec3 = [-Math.sin(lon), Math.cos(lon), 0];
  const north: Vec3 = [-Math.sin(lat) * Math.cos(lon), -Math.sin(lat) * Math.sin(lon), Math.cos(lat)];
  const right = unit(cross(view.look, view.up));
  const half = Math.tan((view.fovDeg / 2) * RAD);
  const pixel = (2 * half) / widthPx;
  // On axes stretched along the pole the ellipsoid is a ball
  const stretch = EARTH_KM / POLAR_KM;
  const eye: Vec3 = [view.positionKm[0], view.positionKm[1], view.positionKm[2] * stretch];
  const c = dot(eye, eye) - EARTH_KM * EARTH_KM;
  const eyeRadius = Math.hypot(...eye);

  // Clouds are soft, so one value does for a block of 2 by 2 pixels
  const clouds = new Float32Array(Math.ceil(widthPx / 2)).fill(Number.NaN);
  const shadows = new Float32Array(clouds.length);
  const eccentricity2 = FLATTENING * (2 - FLATTENING);
  for (let row = 0, at = 0; row < heightPx; row++) {
    if (row % 2 === 0) {
      clouds.fill(Number.NaN);
    }
    const v = (heightPx / 2 - row - 0.5) * pixel;
    for (let column = 0; column < widthPx; column++, at += 4) {
      const u = (column + 0.5 - widthPx / 2) * pixel;
      const dx = view.look[0] + right[0] * u + view.up[0] * v;
      const dy = view.look[1] + right[1] * u + view.up[1] * v;
      const dz = view.look[2] + right[2] * u + view.up[2] * v;
      const sz = dz * stretch;
      const a = dx * dx + dy * dy + sz * sz;
      const b = eye[0] * dx + eye[1] * dy + eye[2] * sz;
      const under = b * b - a * c;
      let color: Rgb;
      if (b >= 0 || under <= 0) {
        // Past the edge of the Earth: a thin blue line of air, then black
        const nearest = b >= 0 ? eyeRadius : Math.sqrt(Math.max(0, dot(eye, eye) - (b * b) / a));
        const glow = Math.exp(-Math.max(0, nearest - EARTH_KM) / 14);
        color = [2 + 120 * glow, 3 + 160 * glow, 6 + 210 * glow];
      } else {
        const t = (-b - Math.sqrt(under)) / a;
        const gx = view.positionKm[0] + dx * t;
        const gy = view.positionKm[1] + dy * t;
        const gz = view.positionKm[2] + dz * t;
        const x = (gx - origin[0]) * east[0] + (gy - origin[1]) * east[1];
        const y = (gx - origin[0]) * north[0] + (gy - origin[1]) * north[1] + (gz - origin[2]) * north[2];
        const distance = t * Math.sqrt(a);
        const block = column >> 1;
        if (Number.isNaN(clouds[block])) {
          clouds[block] = cloudAt(x, y);
          shadows[block] = 1 - 0.45 * cloudAt(x + 3, y - 4);
        }
        const shadow = shadows[block];
        const latDeg = Math.atan2(gz, Math.hypot(gx, gy) * (1 - eccentricity2)) / RAD;
        const ground = withRiver(asSeenFromSpace(groundAt(maps, latDeg, Math.atan2(gy, gx) / RAD)), x, y, flood);
        color = mix([ground[0] * shadow, ground[1] * shadow, ground[2] * shadow], CLOUD, 0.93 * clouds[block]);
        color = mix(color, HAZE, 0.09 + 0.8 * smooth(650, 2600, distance));
      }
      pixels[at] = color[0];
      pixels[at + 1] = color[1];
      pixels[at + 2] = color[2];
      pixels[at + 3] = 255;
    }
  }
  return pixels;
}

/** A JPEG file of a view. Needs a browser. */
export function riverPicture(view: PayloadCameraView, options: RiverSceneOptions): Uint8Array {
  const canvas = document.createElement('canvas');
  canvas.width = view.widthPx;
  canvas.height = view.heightPx;
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('No canvas to draw the picture on');
  }
  context.putImageData(new ImageData(drawRiverScene(view, options), view.widthPx, view.heightPx), 0, 0);
  const [, base64] = canvas.toDataURL('image/jpeg', 0.8).split(',');
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}
