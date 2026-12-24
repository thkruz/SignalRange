/**
 * @file River scene
 * @description Draws what the spacecraft camera sees over Alder Narrows, a made-up
 * river reach. The camera view comes from the simulated spacecraft, so a picture
 * taken while it still turns shows whatever ground, or sky, is really in front of
 * the lens. Pure pixels, no canvas: tests can look at them too.
 */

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

/** Smaller rivers that join it: where, from which bank, how steeply. */
const BRANCHES = [
  { joinX: -96, side: 1, lean: -0.55, bend: 13 },
  { joinX: -41, side: -1, lean: -0.8, bend: 9 },
  { joinX: 33, side: 1, lean: 0.7, bend: 11 },
  { joinX: 104, side: -1, lean: 0.45, bend: 15 },
].map((branch) => ({ ...branch, joinY: course(branch.joinX) }));

type Rgb = [number, number, number];
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

const FOREST: Rgb = [38, 58, 38];
const FOREST_LIGHT: Rgb = [74, 88, 52];
const BOG: Rgb = [112, 100, 66];
const LAKE: Rgb = [17, 32, 46];
const RIVER: Rgb = [58, 66, 62];
const FLOOD: Rgb = [134, 116, 88];
const CLOUD: Rgb = [232, 236, 240];
const HAZE: Rgb = [138, 168, 200];

/** What changes slowly over the ground and in the sky. One set does for a block of 2 by 2 pixels. */
interface Terrain {
  height: number;
  slope: number;
  wet: number;
  lake: number;
  cloud: number;
  shadow: number;
}

const lakeAt = (x: number, y: number, height: number): number => fractal(x / 15 + 9, y / 11 - 33, 4) + 0.1 * (0.5 - height);

function terrainAt(x: number, y: number): Terrain {
  const height = fractal(x / 34 + 40, y / 34 + 40, 4);
  return {
    height,
    slope: noise(x / 5 + 0.1, y / 5 - 0.1) - noise(x / 5, y / 5),
    wet: fractal(x / 9 - 80, y / 9 + 20, 3),
    lake: lakeAt(x, y, height),
    cloud: cloudAt(x, y),
    shadow: 1 - 0.45 * cloudAt(x + 3, y - 4),
  };
}

/** Color of the ground at x km east and y km north of the narrows. */
function groundColor(x: number, y: number, flood: number, { height, slope, wet, lake }: Terrain): Rgb {
  let color = mix(FOREST, FOREST_LIGHT, clamp01((height - 0.35) * 2.2));
  color = mix(color, BOG, 0.75 * smooth(0.56, 0.68, wet) * smooth(0.62, 0.4, height));
  const grain = 0.86 + 0.28 * noise(x * 2.1, y * 2.1) + 0.35 * slope;
  color = [color[0] * grain, color[1] * grain, color[2] * grain];

  // Only a shore needs its own value for each pixel
  const isShore = lake > 0.63 && lake < 0.71;
  color = mix(color, LAKE, smooth(0.665, 0.675, isShore ? lakeAt(x, y, height) : lake));

  for (const { joinX, joinY, side, lean, bend } of BRANCHES) {
    const away = side * (y - joinY);
    // The bends move it 4.2 km at most, and it is under 1 km wide
    if (away > -1 && Math.abs(x - joinX - lean * away) < 6) {
      const middle = joinX + lean * away + 3 * Math.sin(away / bend) + 1.2 * Math.sin(away / 3.7);
      const half = 0.42 * smooth(150, 0, away) + 0.12;
      color = mix(color, RIVER, smooth(half + 0.2, half - 0.1, Math.abs(x - middle)));
    }
  }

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
export function drawRiverScene(view: PayloadCameraView, { narrows, flood }: RiverSceneOptions): Uint8ClampedArray<ArrayBuffer> {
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

  let blocks: (Terrain | undefined)[] = [];
  for (let row = 0, at = 0; row < heightPx; row++) {
    if (row % 2 === 0) {
      blocks = [];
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
        const px = view.positionKm[0] + dx * t - origin[0];
        const py = view.positionKm[1] + dy * t - origin[1];
        const pz = view.positionKm[2] + dz * t - origin[2];
        const x = px * east[0] + py * east[1];
        const y = px * north[0] + py * north[1] + pz * north[2];
        const distance = t * Math.sqrt(a);
        blocks[column >> 1] ??= terrainAt(x, y);
        const terrain = blocks[column >> 1] as Terrain;
        const { cloud, shadow } = terrain;
        const ground = groundColor(x, y, flood, terrain);
        color = mix([ground[0] * shadow, ground[1] * shadow, ground[2] * shadow], CLOUD, 0.93 * cloud);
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
